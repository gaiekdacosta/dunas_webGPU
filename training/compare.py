"""Compares two captures of the scene: PSNR, the 99th percentile of the difference, and a strip
(first, second, difference x10) for the article.

Usage: python compare.py <a.png> <b.png> [strip.png]
"""
import math
import sys

import numpy as np
from PIL import Image


def psnr(a, b):
    """Peak signal-to-noise ratio of two uint8 images, in dB: infinite when they are identical."""
    mse = np.mean((a.astype(np.float64) - b.astype(np.float64)) ** 2)
    return math.inf if mse == 0 else 10 * math.log10(255 ** 2 / mse)


def p99(a, b):
    """99th percentile of the difference in gray levels (ITU-R 601 weights, as Pillow's "L")."""
    gray = np.rint(np.abs(a.astype(np.int16) - b.astype(np.int16)) @ np.array([0.299, 0.587, 0.114]))
    return int(np.percentile(gray, 99, method="inverted_cdf"))


def strip(a, b):
    """a, b and their difference times ten, side by side."""
    diff = np.minimum(np.abs(a.astype(np.int16) - b.astype(np.int16)) * 10, 255).astype(np.uint8)
    return np.concatenate([a, b, diff], axis=1)


def main(a_path, b_path, strip_path=None):
    a, b = (np.asarray(Image.open(p).convert("RGB")) for p in (a_path, b_path))
    print(f"PSNR {psnr(a, b):.1f} dB  p99 {p99(a, b)}")
    if strip_path:
        out = Image.fromarray(strip(a, b))
        out.resize((out.width // 2, out.height // 2), Image.LANCZOS).save(strip_path)


if __name__ == "__main__":
    main(*sys.argv[1:4])
