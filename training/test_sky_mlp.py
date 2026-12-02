import math
import unittest

import numpy as np
import torch

import sky_mlp


class EncodeTest(unittest.TestCase):
    def test_maps_each_input_to_about_minus_one_one(self):
        raw = np.array([
            [0.5, 0.0, 0.0, 1.0],
            [0.8, 1.0, -1.0, -1.0],
            [0.2, -1.0, 1.0, 0.25],
        ])
        x = sky_mlp.encode(raw)
        self.assertEqual(x.shape, (3, 4))
        self.assertEqual(x.dtype, np.float32)
        np.testing.assert_allclose(x[:, 0], [0.0, 1.0, -1.0], atol=1e-6)
        # Heights go through the sky-view LUT's own mapping: sign(lat) * sqrt(|lat| / 90 degrees).
        np.testing.assert_allclose(x[:, 1], [0.0, 1.0, -1.0], atol=1e-6)
        np.testing.assert_allclose(x[:, 2], [0.0, -1.0, 1.0], atol=1e-6)
        # The cosine to the light goes in as it is: the phase functions take care of the sun's halo.
        np.testing.assert_allclose(x[:, 3], [1.0, -1.0, 0.25], atol=1e-6)

    def test_height_mapping_matches_skyview_uv(self):
        y = math.sin(math.pi / 8)  # a quarter of the way up: v = 0.75 in skyview_uv
        np.testing.assert_allclose(sky_mlp.elevation_code(np.array([y])), [0.5], atol=1e-12)


class PhaseTest(unittest.TestCase):
    def test_mirrors_the_phase_functions_of_atmosphere_wgsl(self):
        self.assertAlmostEqual(sky_mlp.rayleigh_phase(0.0), 3 / (16 * math.pi))
        self.assertAlmostEqual(sky_mlp.rayleigh_phase(1.0), 6 / (16 * math.pi))
        # Cornette-Shanks with g = 0.8 towards the light: 3/(8 pi) * (0.36 * 2) / (2.64 * 0.04^1.5).
        self.assertAlmostEqual(sky_mlp.mie_phase(1.0), 3 / (8 * math.pi) * 0.72 / (2.64 * 0.04 ** 1.5), places=9)


class FourierTest(unittest.TestCase):
    def test_appends_sines_and_cosines_octave_by_octave(self):
        x = torch.tensor([[0.5, -0.25, 0.0, 1.0]])
        f = sky_mlp.fourier(x, 2)
        self.assertEqual(f.shape, (1, 20))
        np.testing.assert_allclose(f[0, :4], x[0])
        np.testing.assert_allclose(f[0, 4:8], torch.sin(math.pi * x[0]), atol=1e-6)
        np.testing.assert_allclose(f[0, 8:12], torch.cos(math.pi * x[0]), atol=1e-6)
        np.testing.assert_allclose(f[0, 12:16], torch.sin(2 * math.pi * x[0]), atol=1e-6)
        np.testing.assert_allclose(f[0, 16:20], torch.cos(2 * math.pi * x[0]), atol=1e-6)


class TargetTest(unittest.TestCase):
    def test_log_target_round_trips_and_never_goes_negative(self):
        rgb = np.array([[0.0, 1e-7, 0.3], [1.4, 2e-3, 5e-5]])
        np.testing.assert_allclose(sky_mlp.from_output(sky_mlp.to_target(rgb)), rgb, rtol=1e-9, atol=1e-15)
        self.assertTrue((sky_mlp.from_output(np.array([[-30.0, -30.0, -30.0]])) == 0).all())


class RelativeErrorTest(unittest.TestCase):
    def test_compares_luminance_with_a_floor_for_dark_texels(self):
        truth = np.array([[1.0, 1.0, 1.0], [0.0, 0.0, 0.0]])
        pred = np.array([[1.01, 1.01, 1.01], [1e-5, 1e-5, 1e-5]])
        error = sky_mlp.relative_error(pred, truth, floor=1e-4)
        np.testing.assert_allclose(error, [0.01, 0.1], rtol=1e-9)


class ExportTest(unittest.TestCase):
    def test_layers_reproduce_the_model_with_the_output_scale_folded_in(self):
        torch.manual_seed(0)
        model = sky_mlp.build(width=8, hidden=3, octaves=1)
        layers = sky_mlp.export_layers(model)
        self.assertEqual([np.shape(l["weight"]) for l in layers], [(8, 12), (8, 8), (8, 8), (9, 8)])
        self.assertEqual([len(l["bias"]) for l in layers], [8, 8, 8, 9])

        x = torch.tensor(np.random.default_rng(1).uniform(-1, 1, size=(5, 4)), dtype=torch.float32)
        h = sky_mlp.fourier(x, 1).double().numpy()
        for i, layer in enumerate(layers):
            h = h @ np.array(layer["weight"]).T + np.array(layer["bias"])
            if i < len(layers) - 1:
                h = np.maximum(h, 0)
        c = x[:, 3:4].double().numpy()
        radiance = sky_mlp.rayleigh_phase(c) * np.exp(h[:, 0:3]) + sky_mlp.mie_phase(c) * np.exp(h[:, 3:6]) + np.exp(h[:, 6:9])
        with torch.no_grad():
            expected = model(x).double().numpy()
        np.testing.assert_allclose(np.log(radiance + sky_mlp.EPSILON), expected, rtol=1e-4, atol=1e-4)

    def test_numbers_read_back_as_the_same_float32(self):
        values = np.random.default_rng(2).normal(size=(3, 5)).astype(np.float32)
        written = sky_mlp.f32(values)
        np.testing.assert_array_equal(np.array(written, dtype=np.float32), values)


if __name__ == "__main__":
    unittest.main()
