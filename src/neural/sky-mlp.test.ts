import { describe, expect, it } from 'vitest';
import type { Profiler } from '../gpu/profiler';
import weightsJson from './sky-mlp.json?raw';
import {
  encodeInput,
  fingerprint,
  forward,
  fourier,
  type Layer,
  loadSkyMlp,
  miePhase,
  packWeights,
  parseNeural,
  parseWeights,
  rayleighPhase,
  skyExperiment,
  skyFingerprint,
  skyMlpRadiance,
  skyviewDir,
  type SkyWeights,
} from './sky-mlp';

describe('parseNeural', () => {
  it('reads the experiment arm from the query', () => {
    expect(parseNeural('?neural=march')).toBe('march');
    expect(parseNeural('?bench&preset=high&neural=sky')).toBe('sky');
    expect(parseNeural('?neural=sky-workgroup')).toBe('sky-workgroup');
  });

  it('is null without the flag or with an unknown arm', () => {
    expect(parseNeural('')).toBeNull();
    expect(parseNeural('?bench')).toBeNull();
    expect(parseNeural('?neural')).toBeNull();
    expect(parseNeural('?neural=foo')).toBeNull();
  });
});

describe('loadSkyMlp', () => {
  it('loads the packed weights and the shader constants for both network arms', async () => {
    const { layers, octaves } = parseWeights(weightsJson);
    const width = layers[0].weight.length;
    const hidden = layers.length - 1;
    // MLP_VEC4 in sky-mlp.wgsl: the first layer (features in vec4s per neuron + biases), the other
    // hidden layers, then 9 outputs and their biases in 3 vec4s.
    const in4 = 1 + 2 * octaves;
    const vec4s = width * in4 + width / 4 + (hidden - 1) * (width * width / 4 + width / 4) + (9 * width) / 4 + 3;
    for (const search of ['?neural=sky', '?neural=sky-workgroup']) {
      const mlp = await loadSkyMlp(search);
      expect(mlp?.weights).toHaveLength(vec4s * 4);
      expect(mlp?.wgsl).toContain(`const MLP_WIDTH = ${width}u;`);
      expect(mlp?.wgsl).toContain(`const MLP_HIDDEN = ${hidden}u;`);
      expect(mlp?.wgsl).toContain(`const MLP_OCTAVES = ${octaves}u;`);
    }
  });

  it('loads nothing for the march arm or without the flag', async () => {
    expect(await loadSkyMlp('?neural=march')).toBeUndefined();
    expect(await loadSkyMlp('?bench')).toBeUndefined();
  });
});

describe('skyExperiment', () => {
  const profiler = {} as Profiler;
  const mlp = { weights: new Float32Array(4), wgsl: '' };

  it('gives the march arm only the profiler', () => {
    expect(skyExperiment('?neural=march', profiler)).toEqual({ mode: 'march', profiler });
  });

  it('gives a network arm the loaded network', () => {
    expect(skyExperiment('?neural=sky-workgroup', profiler, mlp)).toEqual({ mode: 'sky-workgroup', profiler, mlp });
  });

  it('refuses a network arm without the network, rather than timing the march under its name', () => {
    expect(() => skyExperiment('?neural=sky', profiler)).toThrow();
  });

  it('leaves the sky as it is without the flag', () => {
    expect(skyExperiment('?bench', profiler, mlp)).toBeUndefined();
  });
});

// A 2 -> 2 -> 1 network small enough to check by hand.
const tiny: Layer[] = [
  { weight: [[1, -2], [0.5, 3]], bias: [0.25, -10] },
  { weight: [[2, -1]], bias: [0.5] },
];

describe('packWeights', () => {
  it('writes each layer as rows of vec4 per neuron, then its biases, padding with zeros', () => {
    expect([...packWeights(tiny)]).toEqual([
      1, -2, 0, 0, 0.5, 3, 0, 0, 0.25, -10, 0, 0,
      2, -1, 0, 0, 0.5, 0, 0, 0,
    ]);
  });
});

describe('forward', () => {
  it('applies ReLU on the hidden layers only', () => {
    // Hidden: [1*1 - 2*2 + 0.25, 0.5*1 + 3*2 - 10] = [-2.75, -3.5] -> ReLU -> [0, 0]; out = 0.5.
    expect(forward(tiny, [1, 2])).toEqual([0.5]);
    // Hidden: [3 + 0.25, 1.5 - 10] -> [3.25, 0]; out = 6.5 + 0.5 = 7.
    expect(forward(tiny, [3, 0])).toEqual([7]);
  });
});

describe('parseWeights', () => {
  const real = JSON.parse(weightsJson);

  it('accepts the trained network', () => {
    expect(parseWeights(weightsJson).layers.at(-1)?.bias).toHaveLength(9);
  });

  it('rejects a network the shader cannot run', () => {
    const variant = (change: (w: typeof real) => void) => {
      const copy = structuredClone(real);
      change(copy);
      return JSON.stringify(copy);
    };
    expect(() => parseWeights(variant((w) => w.layers.pop()))).toThrow();
    expect(() => parseWeights(variant((w) => w.layers[0].weight[3].pop()))).toThrow();
    expect(() => parseWeights(variant((w) => w.layers[1].bias.pop()))).toThrow();
    expect(() => parseWeights(variant((w) => w.layers.at(-1).weight.pop()))).toThrow();
    expect(() => parseWeights(variant((w) => { w.octaves -= 1; }))).toThrow();
  });
});

describe('the trained sky MLP', () => {
  const weights = parseWeights(weightsJson);

  it('matches torch on the pairs it exported', () => {
    for (const { input, output } of weights.pairs) {
      const rgb = skyMlpRadiance(weights, input as [number, number, number, number]);
      rgb.forEach((value, i) => expect(Math.abs(value - output[i])).toBeLessThanOrEqual(1e-4 * output[i] + 1e-9));
    }
  });

  it('is black with the light below the cut-off', () => {
    expect(skyMlpRadiance(weights, [0.5, 0.2, weights.cutoff - 0.01, 0.3])).toEqual([0, 0, 0]);
  });

  it('was trained on the current atmosphere: otherwise retrain the sky MLP (docs/PLANO-REDE-NEURAL.md)', () => {
    expect(weights.fingerprint).toBe(skyFingerprint());
  });
});

describe('encodeInput', () => {
  it('maps altitude and both heights to about -1..1 and keeps the cosine, like sky_mlp.py', () => {
    const encoding = { altitude: [0.5, 0.3] as [number, number] };
    const x = encodeInput([0.8, Math.sin(Math.PI / 8), 0, 0.3], encoding);
    [1, 0.5, 0, 0.3].forEach((v, i) => expect(x[i]).toBeCloseTo(v, 12));
    [-1, -1, 1, -1].forEach((v, i) => expect(encodeInput([0.2, -1, 1, -1], encoding)[i]).toBeCloseTo(v, 12));
  });
});

describe('fourier', () => {
  it('appends sines and cosines octave by octave, like sky_mlp.py', () => {
    const x = [0.5, -0.25, 0, 1];
    const f = fourier(x, 2);
    expect(f).toHaveLength(20);
    const close = (from: number, values: number[]) => values.forEach((v, i) => expect(f[from + i]).toBeCloseTo(v, 12));
    close(0, x);
    close(4, x.map((v) => Math.sin(Math.PI * v)));
    close(8, x.map((v) => Math.cos(Math.PI * v)));
    close(12, x.map((v) => Math.sin(2 * Math.PI * v)));
    close(16, x.map((v) => Math.cos(2 * Math.PI * v)));
  });
});

describe('phase functions', () => {
  it('mirror rayleigh_phase and mie_phase in atmosphere.wgsl', () => {
    expect(rayleighPhase(0)).toBeCloseTo(3 / (16 * Math.PI), 12);
    expect(rayleighPhase(1)).toBeCloseTo(6 / (16 * Math.PI), 12);
    // Cornette-Shanks with g = 0.8 towards the light: 3/(8 pi) * (0.36 * 2) / (2.64 * 0.04^1.5).
    expect(miePhase(1)).toBeCloseTo((3 / (8 * Math.PI)) * 0.72 / (2.64 * 0.04 ** 1.5), 9);
  });
});

describe('skyMlpRadiance', () => {
  it('weights the predicted A, B and C with the phases of the angle to the light', () => {
    // No features beyond the inputs, a dead hidden layer: the outputs are the last biases.
    const [a, b, c] = [[0.1, 0.2, 0.3], [0.01, 0.02, 0.03], [1e-3, 2e-3, 3e-3]];
    const weights: SkyWeights = {
      fingerprint: '',
      encoding: { altitude: [0.5, 0.3] },
      octaves: 0,
      cutoff: -0.3,
      layers: [
        { weight: [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]], bias: [0, 0, 0, 0] },
        { weight: new Array(9).fill([0, 0, 0, 0]), bias: [...a, ...b, ...c].map(Math.log) },
      ],
      pairs: [],
    };
    const cos = 0.7;
    const rgb = skyMlpRadiance(weights, [0.5, 0.2, 0.4, cos]);
    rgb.forEach((v, i) => expect(v).toBeCloseTo(rayleighPhase(cos) * a[i] + miePhase(cos) * b[i] + c[i], 12));
  });
});

describe('skyviewDir', () => {
  it('matches skyview_dir in atmosphere.wgsl at the points sky_data.py checks', () => {
    const close = (a: number[], b: number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 12));
    close(skyviewDir(0.5, 0.5), [1, 0, 0]);
    close(skyviewDir(0.75, 0.5), [0, 0, 1]);
    close(skyviewDir(0.3, 1), [0, 1, 0]);
    close(skyviewDir(0.3, 0), [0, -1, 0]);
    expect(skyviewDir(0.5, 0.75)[1]).toBeCloseTo(Math.sin(Math.PI / 8), 12);
  });
});

describe('fingerprint', () => {
  it('ignores comments and spacing but not code', () => {
    const base = fingerprint('let a = 1.0; // one\nlet b = a;');
    expect(fingerprint('let a = 1.0;\n\n  let b = a; // b')).toBe(base);
    expect(fingerprint('let a = 2.0; let b = a;')).not.toBe(base);
  });
});
