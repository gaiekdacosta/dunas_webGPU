"""Figures for the article: the sky-view LUTs side by side, the error per sun elevation and the
training loss.

Usage: python figures.py <folder with sky-grid-*.{bin,json} from neural.html?grid> <sky-mlp-loss.csv> <out folder>
"""
import csv
import json
import sys
from pathlib import Path

import matplotlib
import numpy as np

import sky_data
from sky_mlp import relative_error

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402

SHOWN = (-6, 3, 30)  # sun elevations in luts.png
ALTITUDE = 1  # index into GRID.altitudes for luts.png


def tonemap(rgb, exposure):
    """Radiance as display bytes: 1 - exp(-exposure * x), then gamma 2.2."""
    return np.rint(255 * (1 - np.exp(-exposure * np.maximum(rgb, 0))) ** (1 / 2.2)).astype(np.uint8)


def error_by_elevation(march, sky, elevations, altitudes):
    """Luminance error of the network per sun elevation, over all altitudes of it (the grid's order)."""
    rows = []
    for e, elevation in enumerate(elevations):
        part = slice(e * altitudes, (e + 1) * altitudes)
        error = relative_error(sky[part].reshape(-1, 3), march[part].reshape(-1, 3))
        rows.append({"elevation": elevation, "mean": float(error.mean()), "p50": float(np.percentile(error, 50)),
                     "p95": float(np.percentile(error, 95)), "max": float(error.max())})
    return rows


def luts_figure(march, sky, grid, path):
    fig, axes = plt.subplots(len(SHOWN), 3, figsize=(12, 2.4 * len(SHOWN)))
    for row, elevation in zip(axes, SHOWN):
        c = grid["elevations"].index(elevation) * len(grid["altitudes"]) + ALTITUDE
        a, b = march[c][::-1], sky[c][::-1]  # zenith at the top
        exposure = 1.6 / max(np.percentile(sky_data.luminance(a), 99), 1e-6)
        error = relative_error(b.reshape(-1, 3), a.reshape(-1, 3)).reshape(a.shape[:2]) * 100
        row[0].imshow(tonemap(a, exposure), interpolation="nearest", aspect="auto")
        row[1].imshow(tonemap(b, exposure), interpolation="nearest", aspect="auto")
        heat = row[2].imshow(error, cmap="magma", vmin=0, vmax=5, interpolation="nearest", aspect="auto")
        for ax, title in zip(row, ["Marcha (original)", "Rede", "Erro de luminância"]):
            ax.set_xticks([])
            ax.set_yticks([])
            ax.set_title(f"{title}, sol a {elevation}°", fontsize=10)
    fig.tight_layout()
    fig.colorbar(heat, ax=axes[:, 2], label="%", shrink=0.8)
    fig.savefig(path, dpi=120)
    plt.close(fig)


def error_figure(rows, path):
    fig, ax = plt.subplots(figsize=(7, 4))
    x = [r["elevation"] for r in rows]
    ax.plot(x, [r["mean"] * 100 for r in rows], "o-", label="média")
    ax.plot(x, [r["p95"] * 100 for r in rows], "s-", label="p95")
    ax.axhline(1, color="C0", linestyle=":", label="meta da média (1%)")
    ax.axhline(3, color="C1", linestyle=":", label="meta do p95 (3%)")
    ax.set_xlabel("Elevação do sol (graus)")
    ax.set_ylabel("Erro relativo de luminância (%)")
    ax.legend()
    ax.grid(alpha=0.3)
    fig.tight_layout()
    fig.savefig(path, dpi=120)
    plt.close(fig)


def loss_figure(loss_csv, path):
    with open(loss_csv) as f:
        rows = list(csv.DictReader(f))
    fig, ax = plt.subplots(figsize=(7, 4))
    epochs = [int(r["epoch"]) for r in rows]
    ax.semilogy(epochs, [float(r["train"]) for r in rows], label="treino")
    ax.semilogy(epochs, [float(r["val"]) for r in rows], label="validação")
    ax.set_xlabel("Época")
    ax.set_ylabel("Erro quadrático médio do log da radiância")
    ax.legend()
    ax.grid(alpha=0.3, which="both")
    fig.tight_layout()
    fig.savefig(path, dpi=120)
    plt.close(fig)


def main(grid_folder, loss_csv, out):
    grid_folder, out = Path(grid_folder), Path(out)
    out.mkdir(parents=True, exist_ok=True)
    march, sky = (sky_data.load(grid_folder / f"sky-grid-{arm}").luts for arm in ("march", "sky"))
    grid = json.loads((grid_folder / "sky-grid-march.json").read_text())["grid"]
    rows = error_by_elevation(march, sky, grid["elevations"], len(grid["altitudes"]))
    all_error = relative_error(sky.reshape(-1, 3), march.reshape(-1, 3))
    print("| Sol | Média | p50 | p95 | Máximo |\n|---|---|---|---|---|")
    for r in rows:
        print(f"| {r['elevation']}° | {r['mean']:.2%} | {r['p50']:.2%} | {r['p95']:.2%} | {r['max']:.1%} |")
    print(f"| **Tudo** | **{all_error.mean():.2%}** | **{np.percentile(all_error, 50):.2%}** | "
          f"**{np.percentile(all_error, 95):.2%}** | {all_error.max():.1%} |")
    luts_figure(march, sky, grid, out / "luts.png")
    error_figure(rows, out / "error-elevation.png")
    loss_figure(loss_csv, out / "loss.png")
    print(f"wrote {out}/luts.png, error-elevation.png and loss.png")


if __name__ == "__main__":
    main(*sys.argv[1:4])
