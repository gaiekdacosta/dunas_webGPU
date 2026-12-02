import unittest

import numpy as np

import figures


class TonemapTest(unittest.TestCase):
    def test_maps_radiance_to_bytes_monotonically_without_clipping_black(self):
        out = figures.tonemap(np.array([0.0, 0.1, 1.0, 1e6]), exposure=1.0)
        self.assertEqual(out.dtype, np.uint8)
        self.assertEqual(out[0], 0)
        self.assertTrue((np.diff(out.astype(int)) > 0).all())
        self.assertEqual(out[-1], 255)


class ErrorByElevationTest(unittest.TestCase):
    def test_summarizes_the_luminance_error_of_each_elevation_over_its_altitudes(self):
        # Two elevations x two altitudes, 1x2 texels: the second elevation is off by 2% everywhere.
        march = np.ones((4, 1, 2, 3), dtype=np.float32)
        sky = march.copy()
        sky[2:] *= 1.02
        rows = figures.error_by_elevation(march, sky, elevations=[-6, 3], altitudes=2)
        self.assertEqual([r["elevation"] for r in rows], [-6, 3])
        self.assertAlmostEqual(rows[0]["mean"], 0.0)
        self.assertAlmostEqual(rows[1]["mean"], 0.02, places=6)
        self.assertAlmostEqual(rows[1]["p95"], 0.02, places=6)


if __name__ == "__main__":
    unittest.main()
