import { ATMOSPHERE_WGSL, type SkyExperiment } from '../atmosphere/sky';
import type { Profiler } from '../gpu/profiler';
import multiscatterWgsl from '../shaders/sky/multiscatter.wgsl?raw';
import skyviewWgsl from '../shaders/sky/skyview.wgsl?raw';
import transmittanceWgsl from '../shaders/sky/transmittance.wgsl?raw';

type Vec3 = [number, number, number];
/** Altitude in km, view height, light height and cosine between view and light. */
export type SkyInput = [number, number, number, number];

/**
 * Arm of the sky experiment (`?neural=`): `march` is the original ray march, `sky` the MLP reading
 * its weights from a uniform buffer and `sky-workgroup` the MLP reading them from workgroup
 * memory. All are refreshed and timed every frame.
 */
export type NeuralMode = 'march' | 'sky' | 'sky-workgroup';
const MODES: NeuralMode[] = ['march', 'sky', 'sky-workgroup'];

/** One dense layer: a row of weights per neuron. */
export interface Layer {
  weight: number[][];
  bias: number[];
}

/** training/sky_mlp.py writes this to sky-mlp.json. */
export interface SkyWeights {
  /** skyFingerprint() of the shaders the training LUTs came from. */
  fingerprint: string;
  encoding: { altitude: [number, number] };
  /** Octaves of sines and cosines the four inputs are expanded into (fourier()). */
  octaves: number;
  /** Light height below which the sky is black. */
  cutoff: number;
  layers: Layer[];
  /** Inputs and outputs computed by torch, to check forward() against. */
  pairs: { input: number[]; output: number[] }[];
}

/** `?neural=march|sky|sky-workgroup` picks the experiment arm; anything else leaves the sky untouched. */
export function parseNeural(search: string): NeuralMode | null {
  const mode = new URLSearchParams(search).get('neural') as NeuralMode;
  return MODES.includes(mode) ? mode : null;
}

/** The network for the arms that run it, fetched only then: the weights stay out of the main bundle. */
export async function loadSkyMlp(search: string): Promise<SkyExperiment['mlp']> {
  const mode = parseNeural(search);
  if (mode !== 'sky' && mode !== 'sky-workgroup') return undefined;
  const weights = parseWeights((await import('./sky-mlp.json?raw')).default);
  return { weights: packWeights(weights.layers), wgsl: skyMlpWgsl(weights) };
}

/** What the sky needs for the experiment the query asks for (`mlp` from loadSkyMlp), or undefined for the normal sky. */
export function skyExperiment(search: string, profiler: Profiler, mlp?: SkyExperiment['mlp']): SkyExperiment | undefined {
  const mode = parseNeural(search);
  if (mode === null || mode === 'march') return mode ? { mode, profiler } : undefined;
  if (!mlp) throw new Error(`?neural=${mode} needs the network: call loadSkyMlp() first`);
  return { mode, profiler, mlp };
}

/** Outputs of the network: log A, log B and log C, rgb each (skyMlpRadiance()). */
const OUTPUTS = 9;
/** g of mie_phase() in atmosphere.wgsl. */
const G = 0.8;

/**
 * Reads sky-mlp.json and checks it is a network the shader runs: the Fourier features of the four
 * inputs -> n -> ... -> n -> 9, n a multiple of 4.
 */
export function parseWeights(text: string): SkyWeights {
  const weights = JSON.parse(text) as SkyWeights;
  const { layers } = weights;
  const width = layers[0]?.weight.length;
  if (layers.length < 2 || width % 4 !== 0) throw new Error('sky-mlp.json: expected hidden layers of n neurons, n a multiple of 4');
  layers.forEach(({ weight, bias }, i) => {
    const inputs = i === 0 ? 4 * (1 + 2 * weights.octaves) : width;
    const outputs = i === layers.length - 1 ? OUTPUTS : width;
    if (weight.length !== outputs || bias.length !== outputs || weight.some((row) => row.length !== inputs)) {
      throw new Error(`sky-mlp.json: layer ${i} should be ${inputs} -> ${outputs}`);
    }
  });
  return weights;
}

/** Layers as sky_mlp() in sky-mlp.wgsl reads them: per neuron its weights in vec4s, then the biases, zero-padded. */
export function packWeights(layers: Layer[]): Float32Array {
  const out: number[] = [];
  const pad = (values: number[]) => out.push(...values, ...new Array((4 - (values.length % 4)) % 4).fill(0));
  for (const { weight, bias } of layers) {
    for (const row of weight) pad(row);
    pad(bias);
  }
  return new Float32Array(out);
}

/** CPU reference of the network: ReLU after every layer but the last. */
export function forward(layers: Layer[], x: number[]): number[] {
  let h = x;
  layers.forEach(({ weight, bias }, i) => {
    h = weight.map((row, n) => row.reduce((sum, w, k) => sum + w * h[k], bias[n]));
    if (i < layers.length - 1) h = h.map((v) => Math.max(v, 0));
  });
  return h;
}

/** A height as the sky-view LUT spaces its rows: sign(lat) * sqrt(|lat| / 90 degrees). */
function elevationCode(y: number): number {
  const lat = Math.asin(Math.min(Math.max(y, -1), 1));
  return Math.sign(lat) * Math.sqrt(Math.abs(lat) / (Math.PI / 2));
}

/** The network's inputs: mirrors encode() in training/sky_mlp.py and sky_mlp_input() in sky-mlp.wgsl. */
export function encodeInput([altitude, viewY, lightY, cos]: SkyInput, encoding: SkyWeights['encoding']): number[] {
  return [(altitude - encoding.altitude[0]) / encoding.altitude[1], elevationCode(viewY), elevationCode(lightY), cos];
}

/** x, then the sines and cosines of pi * 2^k * x for each octave k: mirrors fourier() in sky_mlp.py. */
export function fourier(x: number[], octaves: number): number[] {
  const out = [...x];
  for (let k = 0; k < octaves; k++) {
    const scaled = x.map((v) => Math.PI * 2 ** k * v);
    out.push(...scaled.map(Math.sin), ...scaled.map(Math.cos));
  }
  return out;
}

export function rayleighPhase(c: number): number {
  return (3 / (16 * Math.PI)) * (1 + c * c);
}

/** Cornette-Shanks, as mie_phase() in atmosphere.wgsl. */
export function miePhase(c: number): number {
  const g2 = G * G;
  return ((3 / (8 * Math.PI)) * ((1 - g2) * (1 + c * c))) / ((2 + g2) * (1 + g2 - 2 * G * c) ** 1.5);
}

/**
 * Sky radiance per unit of light, as the sky-view LUT stores it: the network predicts log A, B, C
 * and the radiance is rayleigh_phase * A + mie_phase * B + C, as march_atmosphere() sums it.
 */
export function skyMlpRadiance(weights: SkyWeights, input: SkyInput): Vec3 {
  if (input[2] < weights.cutoff) return [0, 0, 0];
  const y = forward(weights.layers, fourier(encodeInput(input, weights.encoding), weights.octaves)).map(Math.exp);
  const [rayleigh, mie] = [rayleighPhase(input[3]), miePhase(input[3])];
  return [0, 1, 2].map((i) => rayleigh * y[i] + mie * y[3 + i] + y[6 + i]) as Vec3;
}

/** Direction of a sky-view LUT coordinate: mirrors skyview_dir() in atmosphere.wgsl. */
export function skyviewDir(u: number, v: number): Vec3 {
  const az = (u - 0.5) * 2 * Math.PI;
  const c = v * 2 - 1;
  const lat = Math.sign(c) * c * c * Math.PI * 0.5;
  return [Math.cos(lat) * Math.cos(az), Math.sin(lat), Math.cos(lat) * Math.sin(az)];
}

/** FNV-1a of WGSL code without its comments and spacing. */
export function fingerprint(source: string): string {
  const code = source.replace(/\/\/.*$/gm, '').replace(/\s+/g, '');
  let hash = 0x811c9dc5;
  for (let i = 0; i < code.length; i++) hash = Math.imul(hash ^ code.charCodeAt(i), 0x01000193);
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/** Fingerprint of everything the ground-truth sky-view depends on: a change means the weights are stale. */
export function skyFingerprint(): string {
  return fingerprint([ATMOSPHERE_WGSL, transmittanceWgsl, multiscatterWgsl, skyviewWgsl].join('\n'));
}

/** WGSL constants for sky-mlp.wgsl from the trained network. */
function skyMlpWgsl(weights: SkyWeights): string {
  const f = (x: number) => (Number.isInteger(x) ? x.toFixed(1) : String(x));
  const { altitude } = weights.encoding;
  return [
    `const MLP_WIDTH = ${weights.layers[0].weight.length}u;`,
    `const MLP_HIDDEN = ${weights.layers.length - 1}u;`,
    `const MLP_OCTAVES = ${weights.octaves}u;`,
    `const MLP_CUTOFF = ${f(weights.cutoff)};`,
    `const MLP_ALTITUDE = vec2f(${f(altitude[0])}, ${f(altitude[1])});`,
  ].join('\n');
}
