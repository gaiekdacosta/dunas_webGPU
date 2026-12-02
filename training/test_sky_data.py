import json
import math
import tempfile
import unittest
from pathlib import Path

import numpy as np

import sky_data


class SkyviewDirTest(unittest.TestCase):
    def test_matches_skyview_dir_in_atmosphere_wgsl(self):
        # Middle of the LUT: horizon, azimuth 0 -> +x.
        np.testing.assert_allclose(sky_data.skyview_dir(0.5, 0.5), [1.0, 0.0, 0.0], atol=1e-12)
        # A quarter turn of azimuth -> +z.
        np.testing.assert_allclose(sky_data.skyview_dir(0.75, 0.5), [0.0, 0.0, 1.0], atol=1e-12)
        # Top and bottom rows: zenith and nadir.
        np.testing.assert_allclose(sky_data.skyview_dir(0.3, 1.0), [0.0, 1.0, 0.0], atol=1e-12)
        np.testing.assert_allclose(sky_data.skyview_dir(0.3, 0.0), [0.0, -1.0, 0.0], atol=1e-12)
        # More rows near the horizon: v = 0.75 is at a quarter of 90 degrees (latitude = c^2 * pi / 2).
        self.assertAlmostEqual(sky_data.skyview_dir(0.5, 0.75)[1], math.sin(math.pi / 8))

    def test_is_unit_length_over_the_grid(self):
        u, v = np.meshgrid(np.linspace(0, 1, 7), np.linspace(0, 1, 5))
        d = sky_data.skyview_dir(u, v)
        np.testing.assert_allclose(np.linalg.norm(d, axis=0), 1.0, atol=1e-12)


class LoadTest(unittest.TestCase):
    def test_reads_the_lab_files(self):
        width, height = 3, 2
        conditions = [
            {"altitude": 0.3, "sun": [0.0, 1.0, 0.0], "mirrored": False},
            {"altitude": 0.5, "sun": [1.0, 0.0, 0.0], "mirrored": True},
        ]
        texels = np.arange(2 * height * width * 4, dtype=np.float16).reshape(2, height, width, 4)
        with tempfile.TemporaryDirectory() as folder:
            prefix = Path(folder) / "sky-dataset"
            prefix.with_suffix(".bin").write_bytes(texels.tobytes())
            prefix.with_suffix(".json").write_text(json.dumps({"lut": [width, height], "format": "rgba16float", "conditions": conditions}))
            data = sky_data.load(prefix)
        self.assertEqual(data.luts.shape, (2, height, width, 3))
        self.assertEqual(data.luts.dtype, np.float32)
        np.testing.assert_array_equal(data.luts[1, 1, 2], texels[1, 1, 2, :3].astype(np.float32))
        np.testing.assert_allclose(data.altitude, [0.3, 0.5])
        np.testing.assert_allclose(data.sun[1], [1.0, 0.0, 0.0])
        np.testing.assert_array_equal(data.mirrored, [False, True])


class SplitTest(unittest.TestCase):
    def test_keeps_whole_conditions_apart_and_repeats(self):
        train, val = sky_data.split(100, 0.2, seed=3)
        self.assertEqual(len(val), 20)
        self.assertEqual(set(train) | set(val), set(range(100)))
        self.assertFalse(set(train) & set(val))
        again = sky_data.split(100, 0.2, seed=3)
        np.testing.assert_array_equal(train, again[0])


class SamplesTest(unittest.TestCase):
    def test_inputs_are_altitude_view_height_light_height_and_their_cosine(self):
        width, height = 4, 2
        luts = np.ones((1, height, width, 3), dtype=np.float32)
        data = sky_data.Dataset(luts=luts, altitude=np.array([0.4]), sun=np.array([[0.0, 1.0, 0.0]]), mirrored=np.array([False]))
        inputs, targets = sky_data.samples(data, [0])
        self.assertEqual(inputs.shape, (width * height, 4))
        self.assertEqual(targets.shape, (width * height, 3))
        np.testing.assert_allclose(inputs[:, 0], 0.4)
        # Light at the zenith: the cosine between view and light is the view height.
        np.testing.assert_allclose(inputs[:, 3], inputs[:, 1], atol=1e-6)
        np.testing.assert_allclose(inputs[:, 2], 1.0)

    def test_can_take_a_repeatable_random_subset_of_texels_per_lut(self):
        width, height = 8, 4
        luts = np.arange(2 * height * width * 3, dtype=np.float32).reshape(2, height, width, 3)
        # A light off the zenith and off the columns' symmetry axes, so every texel has its own inputs.
        sun = [0.6 * np.cos(0.3), 0.8, 0.6 * np.sin(0.3)]
        data = sky_data.Dataset(luts=luts, altitude=np.array([0.3, 0.6]), sun=np.array([sun] * 2), mirrored=np.array([False, False]))
        inputs, targets = sky_data.samples(data, [0, 1], per_lut=5, seed=4)
        self.assertEqual(inputs.shape, (10, 4))
        np.testing.assert_allclose(inputs[:5, 0], 0.3)
        np.testing.assert_allclose(inputs[5:, 0], 0.6)
        # Each target is the texel its inputs describe: the pairs come from the same places.
        full_in, full_out = sky_data.samples(data, [1])
        for row_in, row_out in zip(inputs[5:], targets[5:]):
            match = np.flatnonzero((np.abs(full_in - row_in) < 1e-7).all(axis=1))
            np.testing.assert_array_equal(full_out[match[0]], row_out)
        again = sky_data.samples(data, [0, 1], per_lut=5, seed=4)
        np.testing.assert_array_equal(inputs, again[0])


if __name__ == "__main__":
    unittest.main()
