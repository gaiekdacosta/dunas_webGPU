"""Ground-truth sky-view LUTs from the lab page (neural.html?dataset) and the checks run on them.

Usage: python sky_data.py <folder with sky-dataset.bin and sky-dataset.json>
"""
import json
import sys
from dataclasses import dataclass
from pathlib import Path

import numpy as np

R_GROUND = 6360.0  # atmosphere.wgsl


def skyview_dir(u, v):
    """Direction of a sky-view LUT coordinate: mirror of skyview_dir() in atmosphere.wgsl (x, y, z stacked)."""
    u, v = np.asarray(u, dtype=np.float64), np.asarray(v, dtype=np.float64)
    az = (u - 0.5) * 2 * np.pi
    c = v * 2 - 1
    lat = np.sign(c) * c * c * np.pi * 0.5
    return np.stack([np.cos(lat) * np.cos(az), np.sin(lat), np.cos(lat) * np.sin(az)])


def luminance(rgb):
    return rgb @ np.array([0.2126, 0.7152, 0.0722], dtype=rgb.dtype)


@dataclass
class Dataset:
    luts: np.ndarray  # [condition, row, column, rgb] float32
    altitude: np.ndarray  # [condition] km
    sun: np.ndarray  # [condition, xyz]
    mirrored: np.ndarray  # [condition] bool

    @property
    def size(self):
        return self.luts.shape[2], self.luts.shape[1]


def load(prefix):
    """Reads <prefix>.bin (raw rgba16float LUTs, one after the other) and <prefix>.json (the conditions)."""
    prefix = Path(prefix)
    meta = json.loads(prefix.with_suffix(".json").read_text())
    width, height = meta["lut"]
    conditions = meta["conditions"]
    raw = np.frombuffer(prefix.with_suffix(".bin").read_bytes(), dtype="<f2")
    luts = raw.reshape(len(conditions), height, width, 4)[..., :3].astype(np.float32)
    return Dataset(
        luts=luts,
        altitude=np.array([c["altitude"] for c in conditions]),
        sun=np.array([c["sun"] for c in conditions]),
        mirrored=np.array([c["mirrored"] for c in conditions]),
    )


def split(count, val_share, seed):
    """Indices of whole conditions for training and for validation, so no LUT is in both."""
    order = np.random.default_rng(seed).permutation(count)
    val = int(round(count * val_share))
    return np.sort(order[val:]), np.sort(order[:val])


def texel_dirs(width, height):
    """Directions at the texel centers, [3, row, column]."""
    u = (np.arange(width) + 0.5) / width
    v = (np.arange(height) + 0.5) / height
    uu, vv = np.meshgrid(u, v)
    return skyview_dir(uu, vv)


def samples(data, conditions, per_lut=None, seed=0):
    """Texels of the given conditions as (altitude km, view y, light y, cos view-light) -> rgb: all of
    them, or `per_lut` drawn at random from each LUT (repeatable with `seed`)."""
    width, height = data.size
    all_dirs = texel_dirs(width, height).reshape(3, -1)
    rng = np.random.default_rng(seed)
    inputs, targets = [], []
    for c in conditions:
        pick = np.arange(all_dirs.shape[1]) if per_lut is None else rng.choice(all_dirs.shape[1], per_lut, replace=False)
        dirs, sun = all_dirs[:, pick], data.sun[c]
        inputs.append(np.stack([
            np.full(len(pick), data.altitude[c]),
            dirs[1],
            np.full(len(pick), sun[1]),
            sun @ dirs,
        ], axis=1).astype(np.float32))
        targets.append(data.luts[c].reshape(-1, 3)[pick])
    return np.concatenate(inputs), np.concatenate(targets)


def ground_rows(altitude, dir_y):
    """Rows whose ray hits the ground (dist_to_ground in atmosphere.wgsl) for a camera at this altitude."""
    r = R_GROUND + altitude
    return dir_y < -np.sqrt(1 - (R_GROUND / r) ** 2)


def check(folder):
    """The phase-2 gate: values, symmetry, horizon jump, the dark-sky cut-off and where the sun shows."""
    data = load(Path(folder) / "sky-dataset")
    width, height = data.size
    lum = luminance(data.luts)
    print(f"conditions {len(data.altitude)} ({data.mirrored.sum()} mirrored), LUT {width}x{height}")
    print(f"finite: {np.isfinite(data.luts).all()}  negative: {(data.luts < 0).sum()}")
    positive = data.luts[data.luts > 0]
    print(f"rgb range: min positive {positive.min():.3e}, max {data.luts.max():.3e}, zeros {(data.luts == 0).mean():.2%}")

    # Mirror symmetry around the light: columns k + i and k - 1 - i of a mirrored condition, in
    # f16 steps (relative error is meaningless among the subnormals, where one step is up to 100%).
    worst = 0
    for c in np.flatnonzero(data.mirrored):
        sun = data.sun[c]
        k = int(round((np.arctan2(sun[2], sun[0]) / (2 * np.pi) + 0.5) * width)) % width
        i = np.arange(width // 2)
        a, b = (data.luts[c][:, (k + j) % width].astype(np.float16).view(np.int16).astype(int) for j in (i, -1 - i))
        worst = max(worst, np.abs(a - b).max())
    print(f"mirror symmetry: worst difference {worst} f16 steps")

    # Horizon: the row where rays stop reaching the top of the atmosphere and hit the ground.
    dir_y = texel_dirs(width, height)[1][:, 0]
    jumps, steps, first_ground = [], [], []
    for c in range(len(data.altitude)):
        ground = ground_rows(data.altitude[c], dir_y)
        g = np.flatnonzero(ground).max()
        first_ground.append(g)
        if data.sun[c][1] < 0.05:
            continue
        ratio = np.abs(np.log(np.maximum(lum[c, g + 1], 1e-9) / np.maximum(lum[c, g], 1e-9)))
        jumps.append(np.median(ratio))
        rows = np.abs(np.log(np.maximum(lum[c, 1:], 1e-9) / np.maximum(lum[c, :-1], 1e-9)))
        rows[g] = np.nan
        steps.append(np.nanmedian(rows))
    print(f"last ground row: {min(first_ground)}..{max(first_ground)} (of {height})")
    print(f"horizon jump |log ratio| (sun up): median {np.median(jumps):.3f}, max {np.max(jumps):.3f};"
          f" typical row step {np.median(steps):.3f}")

    # How dark the sky gets as the light goes down, against a day sky.
    sun_y = data.sun[:, 1]
    day = np.median(lum[sun_y > 0.3])
    print(f"median day luminance {day:.3e}; max luminance by light height (ratio to day):")
    for low, high in [(-0.6, -0.5), (-0.5, -0.4), (-0.4, -0.35), (-0.35, -0.3), (-0.3, -0.2), (-0.2, -0.1), (-0.1, 0.0)]:
        band = (sun_y >= low) & (sun_y < high)
        if band.any():
            peak = lum[band].max()
            print(f"  [{low:+.2f}, {high:+.2f}): {band.sum():3d} LUTs, max {peak:.3e} ({peak / day:.1e})")

    # In the row at the light's height the brightest column should be the light's (Mie halo): checks
    # that the frame layout carries the light. (The dusty horizon can outshine the halo, so not the whole LUT.)
    errors = []
    for c in np.flatnonzero((sun_y > 0.1) & (sun_y < 0.8)):
        sun = data.sun[c]
        column = np.argmax(lum[c, np.argmin(np.abs(dir_y - sun[1]))])
        azimuth = (column + 0.5) / width * 2 * np.pi - np.pi
        errors.append(np.degrees(np.abs((azimuth - np.arctan2(sun[2], sun[0]) + np.pi) % (2 * np.pi) - np.pi)))
    print(f"brightest column in the light's row, off its azimuth: median {np.median(errors):.2f} deg,"
          f" max {np.max(errors):.2f} deg (half a column: {180 / width:.2f})")


if __name__ == "__main__":
    check(sys.argv[1])
