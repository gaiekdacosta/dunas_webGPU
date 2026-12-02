"""Trains the sky MLP on the ground-truth sky-view LUTs and writes the weights for the game.

Usage: python sky_mlp.py <folder with sky-dataset.*> <weights json, e.g. ../src/neural/sky-mlp.json> [epochs]

The network does not predict the radiance itself. march_atmosphere() in atmosphere.wgsl sums
rayleigh_phase(cos) * A + mie_phase(cos) * B + C along the ray, and both phases are constant on
it, so the network predicts log A, log B and log C (smooth) and the sharp halo of the sun comes
from the exact phase functions. Its four inputs are expanded into sines and cosines first
(Fourier features), which lets a small ReLU network follow fast changes near the horizon.

Mirrored in src/neural/sky-mlp.ts (encodeInput, fourier, skyMlpRadiance) and
src/shaders/sky/sky-mlp.wgsl: keep the three in sync.
"""
import csv
import json
import math
import sys
import time
from pathlib import Path

import numpy as np
import torch

import sky_data

WIDTH = 32
HIDDEN = 3
OCTAVES = 3
OUTPUTS = 9  # log A, log B, log C, rgb each
# The last layer's raw output is scaled by this and shifted by that during training (logs of the
# sky span about -11.5..0.4); export_layers() folds both into its weights, so the shader never sees them.
OUTPUT = (3.0, -6.0)
# Training compares log(rgb + EPSILON): the sky spans seven orders of magnitude from noon to night.
EPSILON = 1e-5
# Below this light height the ground-truth sky is exactly zero (phase 2), so the shader skips the network.
CUTOFF = -0.3
# Altitude in km -> (altitude - center) / half range: 0.2..0.8 km becomes -1..1.
ALTITUDE = (0.5, 0.3)
G = 0.8  # mie_phase() in atmosphere.wgsl
# Texels drawn from each LUT: more LUTs with fewer texels each generalize better within the same memory.
PER_LUT = 6144
# Relative errors are measured against at least the smallest normal f16, the precision of the LUT.
FLOOR = 6.1e-5
BANDS = [(-0.3, -0.1), (-0.1, 0.0), (0.0, 0.1), (0.1, 0.3), (0.3, 1.0)]


def elevation_code(y):
    """A height (y of a unit direction) as the sky-view LUT spaces its rows: more resolution at the horizon."""
    lat = np.arcsin(np.clip(y, -1, 1))
    return np.sign(lat) * np.sqrt(np.abs(lat) / (np.pi / 2))


def encode(raw):
    """(altitude km, view y, light y, cos view-light) -> the network's four inputs."""
    raw = np.asarray(raw, dtype=np.float64)
    return np.stack([
        (raw[:, 0] - ALTITUDE[0]) / ALTITUDE[1],
        elevation_code(raw[:, 1]),
        elevation_code(raw[:, 2]),
        raw[:, 3],
    ], axis=1).astype(np.float32)


def rayleigh_phase(c):
    return 3 / (16 * math.pi) * (1 + c * c)


def mie_phase(c):
    g2 = G * G
    return 3 / (8 * math.pi) * ((1 - g2) * (1 + c * c)) / ((2 + g2) * (1 + g2 - 2 * G * c) ** 1.5)


def fourier(x, octaves):
    """x, then sin and cos of pi * 2^k * x for each octave k."""
    return torch.cat([x] + [f(math.pi * 2 ** k * x) for k in range(octaves) for f in (torch.sin, torch.cos)], dim=1)


def to_target(rgb):
    return np.log(np.asarray(rgb, dtype=np.float64) + EPSILON)


def from_output(y):
    return np.maximum(np.exp(y) - EPSILON, 0)


def relative_error(pred, truth, floor=FLOOR):
    """Luminance error relative to the true luminance (at least `floor`), per texel."""
    p, t = sky_data.luminance(np.asarray(pred, dtype=np.float64)), sky_data.luminance(np.asarray(truth, dtype=np.float64))
    return np.abs(p - t) / np.maximum(t, floor)


class SkyNet(torch.nn.Module):
    """Encoded inputs -> Fourier features -> ReLU layers -> log A, B, C -> log(radiance + EPSILON)."""

    def __init__(self, width, hidden, octaves):
        super().__init__()
        self.octaves = octaves
        layers = [torch.nn.Linear(4 * (1 + 2 * octaves), width), torch.nn.ReLU()]
        for _ in range(hidden - 1):
            layers += [torch.nn.Linear(width, width), torch.nn.ReLU()]
        self.body = torch.nn.Sequential(*layers, torch.nn.Linear(width, OUTPUTS))

    def forward(self, x):
        # The clamp only keeps early training from overflowing; trained outputs stay far below it.
        y = torch.clamp(self.body(fourier(x, self.octaves)) * OUTPUT[0] + OUTPUT[1], max=10.0)
        c = x[:, 3:4]
        radiance = rayleigh_phase(c) * torch.exp(y[:, 0:3]) + mie_phase(c) * torch.exp(y[:, 3:6]) + torch.exp(y[:, 6:9])
        return torch.log(radiance + EPSILON)


def build(width=WIDTH, hidden=HIDDEN, octaves=OCTAVES):
    return SkyNet(width, hidden, octaves)


def export_layers(model):
    """Each Linear as {weight: [out][in], bias: [out]}, the order packWeights() in sky-mlp.ts expects,
    with the output scale folded into the last one."""
    linears = [m for m in model.body if isinstance(m, torch.nn.Linear)]
    layers = []
    for i, m in enumerate(linears):
        weight, bias = m.weight.detach().double().numpy(), m.bias.detach().double().numpy()
        if i == len(linears) - 1:
            weight, bias = weight * OUTPUT[0], bias * OUTPUT[0] + OUTPUT[1]
        layers.append({"weight": f32(weight), "bias": f32(bias)})
    return layers


def f32(values):
    """float32 values as JSON numbers: 9 significant digits are enough to read each one back exactly."""
    return [f32(v) for v in values] if np.ndim(values) > 1 else [float(f"{v:.9g}") for v in np.asarray(values, dtype=np.float32)]


def predict(model, raw):
    with torch.no_grad():
        y = model(torch.from_numpy(encode(raw))).numpy()
    return from_output(y.astype(np.float64))


def train(x, y, val_x, val_y, epochs, batch, lr, seed):
    """Adam on the MSE of the log radiance, cosine-decayed; returns the model and the loss per epoch."""
    torch.manual_seed(seed)
    model = build()
    x, y, val_x, val_y = (torch.from_numpy(np.ascontiguousarray(a, dtype=np.float32)) for a in (x, y, val_x, val_y))
    optimizer = torch.optim.Adam(model.parameters(), lr=lr)
    steps = epochs * math.ceil(len(x) / batch)
    schedule = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, steps, eta_min=lr * 0.01)
    generator = torch.Generator().manual_seed(seed)
    curve = []
    for epoch in range(epochs):
        started = time.time()
        order = torch.randperm(len(x), generator=generator)
        total = 0.0
        for k in range(0, len(x), batch):
            idx = order[k:k + batch]
            loss = torch.nn.functional.mse_loss(model(x[idx]), y[idx])
            optimizer.zero_grad()
            loss.backward()
            optimizer.step()
            schedule.step()
            total += loss.item() * len(idx)
        with torch.no_grad():
            val = torch.nn.functional.mse_loss(model(val_x), val_y).item()
        curve.append((epoch + 1, total / len(x), val))
        print(f"epoch {epoch + 1:3d}  train {total / len(x):.3e}  val {val:.3e}  ({time.time() - started:.1f} s)", flush=True)
    return model, curve


def report(model, raw, truth):
    """Relative luminance error on held-out texels, overall and per light-height band."""
    error = relative_error(predict(model, raw), truth)
    light = raw[:, 2]
    summary = lambda e: {"texels": int(e.size), "mean": float(e.mean()), "p50": float(np.percentile(e, 50)),
                         "p95": float(np.percentile(e, 95)), "max": float(e.max())}
    out = {"all": summary(error), "bands": {}}
    for low, high in BANDS:
        band = (light >= low) & (light < high)
        if band.any():
            out["bands"][f"{low:+.1f}..{high:+.1f}"] = summary(error[band])
    return out


def main(folder, weights_path, epochs=80, batch=8192, lr=3e-3, seed=1):
    folder = Path(folder)
    data = sky_data.load(folder / "sky-dataset")
    meta = json.loads((folder / "sky-dataset.json").read_text())
    usable = np.flatnonzero(data.sun[:, 1] >= CUTOFF)
    train_at, val_at = sky_data.split(len(usable), 0.2, seed)
    train_c, val_c = usable[train_at], usable[val_at]
    raw, rgb = sky_data.samples(data, train_c, PER_LUT, seed)
    val_raw, val_rgb = sky_data.samples(data, val_c, 4096, seed + 1)
    del data
    print(f"{len(train_c)} training LUTs ({len(raw)} texels), {len(val_c)} held out ({len(val_raw)} texels)")

    model, curve = train(encode(raw), to_target(rgb), encode(val_raw), to_target(val_rgb), epochs, batch, lr, seed)
    metrics = report(model, val_raw, val_rgb)
    print(json.dumps(metrics, indent=1))

    # Pairs to check the TypeScript forward pass against torch: held-out texels that are not dark.
    pick = np.random.default_rng(seed).choice(np.flatnonzero(sky_data.luminance(val_rgb) > 1e-3), 16, replace=False)
    pairs = [{"input": val_raw[i].astype(float).tolist(), "output": predict(model, val_raw[i:i + 1])[0].tolist()} for i in pick]

    weights = {
        "fingerprint": meta.get("fingerprint"),
        "encoding": {"altitude": ALTITUDE},
        "octaves": OCTAVES,
        "cutoff": CUTOFF,
        "layers": export_layers(model),
        "pairs": pairs,
        "training": {"epochs": epochs, "batch": batch, "lr": lr, "seed": seed, "perLut": PER_LUT,
                     "lutsTrain": len(train_c), "lutsHeldOut": len(val_c), "texelsTrain": len(raw)},
        "heldOut": metrics,
    }
    Path(weights_path).write_text(json.dumps(weights) + "\n")
    with open(folder / "sky-mlp-loss.csv", "w", newline="") as f:
        csv.writer(f).writerows([("epoch", "train", "val"), *curve])
    print(f"wrote {weights_path} and {folder / 'sky-mlp-loss.csv'}")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2], *(int(a) for a in sys.argv[3:4]))
