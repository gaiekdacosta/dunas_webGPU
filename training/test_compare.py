import math
import unittest

import numpy as np

import compare


class PsnrTest(unittest.TestCase):
    def test_identical_images_are_infinitely_close(self):
        a = np.random.default_rng(0).integers(0, 256, size=(4, 5, 3), dtype=np.uint8)
        self.assertEqual(compare.psnr(a, a.copy()), math.inf)

    def test_known_case(self):
        # Every channel off by 1: MSE 1, PSNR = 10 log10(255^2) = 48.13 dB.
        a = np.full((2, 3, 3), 100, dtype=np.uint8)
        self.assertAlmostEqual(compare.psnr(a, a + 1), 20 * math.log10(255), places=9)

    def test_does_not_wrap_around_uint8(self):
        a, b = np.zeros((1, 1, 3), dtype=np.uint8), np.full((1, 1, 3), 255, dtype=np.uint8)
        self.assertAlmostEqual(compare.psnr(a, b), 0.0, places=9)
        self.assertAlmostEqual(compare.psnr(b, a), 0.0, places=9)


class P99Test(unittest.TestCase):
    def test_is_the_99th_percentile_of_the_gray_difference(self):
        a = np.zeros((10, 10, 3), dtype=np.uint8)
        b = a.copy()
        b[0, 0] = 200  # one pixel in a hundred
        b[0, 1] = 10  # and another, below it
        self.assertEqual(compare.p99(a, b), 10)


class StripTest(unittest.TestCase):
    def test_puts_both_images_and_their_difference_times_ten_side_by_side(self):
        a = np.zeros((4, 6, 3), dtype=np.uint8)
        b = a.copy()
        b[:, :, 0] = 3
        out = compare.strip(a, b)
        self.assertEqual(out.shape, (4, 18, 3))
        np.testing.assert_array_equal(out[:, 12:, 0], 30)
        np.testing.assert_array_equal(out[:, 6:12], b)


if __name__ == "__main__":
    unittest.main()
