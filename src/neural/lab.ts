// Neural-sky lab (neural.html, dev only).
// `?dataset` computes the ground-truth sky-view LUT for every condition of DATASET with the real
// Sky class and offers the raw rgba16float bytes (sky-dataset.bin) and the conditions
// (sky-dataset.json) for training/sky_data.py.
// `?parity` runs both arms of the sky MLP (weights in uniform and in workgroup memory) on the GPU
// for a few conditions and compares every texel with the CPU reference (skyMlpRadiance); prints
// `neural-parity {json}`.
// `?grid` computes the LUTs of the fixed GRID with the march and with the MLP, prints the luminance
// error per sun elevation (`neural-grid {json}`) and offers both sets of LUTs for the figures.
import { Sky } from '../atmosphere/sky';
import { Profiler } from '../gpu/profiler';
import { cameraHeight, type Condition, DATASET, datasetConditions, halfToFloat } from './dataset';
import { GRID, gridConditions, luminanceErrors, summarize } from './grid';
import weightsJson from './sky-mlp.json?raw';
import { loadSkyMlp, type NeuralMode, parseWeights, skyExperiment, skyFingerprint, skyMlpRadiance, skyviewDir } from './sky-mlp';

/** Floats in the `Frame` struct (FRAME_FLOATS in app.ts); camera_pos starts at 32 and sun_dir at 36. */
const FRAME_FLOATS = 92;
const BYTES_PER_TEXEL = 8; // rgba16float
/** Parity tolerance: relative, against at least the smallest normal f16 (the LUT stores f16). */
const PARITY = { conditions: 8, tolerance: 2e-3, floor: 6.1e-5 };

const status = document.getElementById('status')!;
const links = document.getElementById('links')!;

/** The sun-lit sky-view LUT of every condition, one after the other, as the GPU stored them. */
async function computeLuts(conditions: Condition[], mode: NeuralMode): Promise<ArrayBuffer> {
  const adapter = await navigator.gpu?.requestAdapter();
  if (!adapter) throw new Error('WebGPU unavailable');
  // No timestamp-query: the Profiler stays idle, and the experiment only forces a refresh per condition.
  const device = await adapter.requestDevice();
  device.addEventListener('uncapturederror', (event) => console.error(`WebGPU error: ${event.error.message}`));
  const frame = new Float32Array(FRAME_FLOATS);
  const frameBuffer = device.createBuffer({ size: frame.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const search = `?neural=${mode}`;
  const sky = new Sky(device, frameBuffer, skyExperiment(search, new Profiler(device), await loadSkyMlp(search)));

  const [width, height] = DATASET.lut;
  const bytesPerLut = width * height * BYTES_PER_TEXEL;
  const readback = device.createBuffer({ size: bytesPerLut * conditions.length, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  conditions.forEach(({ altitude, sun }, i) => {
    const y = cameraHeight(altitude);
    frame.set([0, y, 0], 32);
    frame.set(sun, 36);
    device.queue.writeBuffer(frameBuffer, 0, frame);
    const encoder = device.createCommandEncoder();
    sky.encodeCompute(encoder, sun, y);
    encoder.copyTextureToBuffer(
      { texture: sky.skyviewTexture },
      { buffer: readback, offset: i * bytesPerLut, bytesPerRow: width * BYTES_PER_TEXEL },
      [width, height],
    );
    device.queue.submit([encoder.finish()]);
  });
  await readback.mapAsync(GPUMapMode.READ);
  const bytes = readback.getMappedRange().slice(0);
  readback.unmap();
  sky.destroy();
  device.destroy();
  return bytes;
}

async function dataset(): Promise<void> {
  const conditions = datasetConditions();
  const bytes = await computeLuts(conditions, 'march');
  const meta = { lut: DATASET.lut, format: 'rgba16float', fingerprint: skyFingerprint(), settings: DATASET, conditions };
  offer('sky-dataset.bin', new Blob([bytes]));
  offer('sky-dataset.json', new Blob([JSON.stringify(meta)], { type: 'application/json' }));
  status.textContent = `${conditions.length} LUTs (${(bytes.byteLength / 1e6).toFixed(1)} MB)`;
  document.body.dataset.done = 'dataset';
}

async function parity(): Promise<void> {
  const weights = parseWeights(weightsJson);
  const usable = datasetConditions().filter((c) => c.sun[1] >= weights.cutoff);
  const step = Math.floor(usable.length / PARITY.conditions);
  const conditions = usable.filter((_, i) => i % step === 0).slice(0, PARITY.conditions);
  const [width, height] = DATASET.lut;
  const cpu = conditions.flatMap(({ altitude, sun }) => {
    const out: number[] = [];
    for (let row = 0; row < height; row++) {
      for (let column = 0; column < width; column++) {
        const dir = skyviewDir((column + 0.5) / width, (row + 0.5) / height);
        const cos = dir[0] * sun[0] + dir[1] * sun[1] + dir[2] * sun[2];
        out.push(...skyMlpRadiance(weights, [altitude, dir[1], sun[1], cos]), 1);
      }
    }
    return out;
  });

  const results = [];
  for (const mode of ['sky', 'sky-workgroup'] as const) {
    const gpu = Array.from(new Uint16Array(await computeLuts(conditions, mode)), halfToFloat);
    let worst = 0;
    let worstAt = {};
    cpu.forEach((value, i) => {
      if (i % 4 === 3) return;
      const error = Math.abs(gpu[i] - value) / Math.max(value, PARITY.floor);
      if (error > worst) {
        worst = error;
        worstAt = { texel: Math.floor(i / 4), channel: i % 4, gpu: gpu[i], cpu: value };
      }
    });
    results.push({ mode, worst, worstAt, pass: worst <= PARITY.tolerance });
  }
  const result = { conditions: conditions.length, texels: conditions.length * width * height, results, pass: results.every((r) => r.pass) };
  console.info('neural-parity', JSON.stringify(result));
  status.textContent = results.map((r) => `${r.mode}: pior diferença relativa ${r.worst.toExponential(2)}`).join('; ') +
    ` (limite ${PARITY.tolerance}) ${result.pass ? 'OK' : 'FALHOU'}`;
  document.body.dataset.done = 'parity';
}

async function grid(): Promise<void> {
  const conditions = gridConditions();
  const march = await computeLuts(conditions, 'march');
  const sky = await computeLuts(conditions, 'sky');
  const [truth, pred] = [march, sky].map((bytes) => Array.from(new Uint16Array(bytes), halfToFloat));
  const perElevation = GRID.altitudes.length * DATASET.lut[0] * DATASET.lut[1] * 4;
  const rows = GRID.elevations.map((elevation, e) => {
    const [from, to] = [e * perElevation, (e + 1) * perElevation];
    return { elevation, ...summarize(luminanceErrors(pred.slice(from, to), truth.slice(from, to), PARITY.floor)) };
  });
  const all = summarize(luminanceErrors(pred, truth, PARITY.floor));
  console.info('neural-grid', JSON.stringify({ grid: GRID, rows, all }));
  // The same files as the dataset, so training/sky_data.py reads them.
  const meta = JSON.stringify({ lut: DATASET.lut, format: 'rgba16float', fingerprint: skyFingerprint(), grid: GRID, conditions });
  for (const [name, bytes] of [['march', march], ['sky', sky]] as const) {
    offer(`sky-grid-${name}.bin`, new Blob([bytes]));
    offer(`sky-grid-${name}.json`, new Blob([meta], { type: 'application/json' }));
  }
  status.textContent = `grade: erro médio ${(all.mean * 100).toFixed(2)}%, p95 ${(all.p95 * 100).toFixed(2)}%`;
  document.body.dataset.done = 'grid';
}

function offer(name: string, blob: Blob): void {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.textContent = name;
  links.append(link);
}

const query = new URLSearchParams(location.search);
const run = query.has('dataset') ? dataset : query.has('parity') ? parity : query.has('grid') ? grid : null;
if (run) {
  status.textContent = 'Calculando...';
  run().catch((error: unknown) => {
    status.textContent = String(error);
    console.error(error);
  });
}
