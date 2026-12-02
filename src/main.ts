import { App } from './app';
import { describeAdapter } from './bench/adapter';
import { Benchmark } from './bench/benchmark';
import { detectPreset, parsePreset, PRESETS, type PresetName } from './config/presets';
import { seedFromHash, WORLD } from './config/world';
import { initGpu } from './gpu/device';
import { loadSkyMlp } from './neural/sky-mlp';
import { showFallback } from './ui/fallback';
import { Flash } from './ui/flash';
import { showReport } from './ui/report';
import { showStart } from './ui/start';

const PRESET_KEY = 'dunas.preset';
const STATS_KEY = 'dunas.stats';

const canvas = document.querySelector<HTMLCanvasElement>('#scene')!;
const ui = document.querySelector<HTMLElement>('#ui')!;
/** `?bench` measures a fixed run and `?gpuinfo` shows what the browser exposes of the GPU; `?preset=` picks the quality for this visit. */
const query = new URLSearchParams(location.search);
const bench = query.has('bench') ? new Benchmark() : undefined;

// Settings are remembered between visits and across a lost device.
let preset: PresetName | null = parsePreset(query.get('preset')) ?? parsePreset(load(PRESET_KEY));
let statsVisible = bench !== undefined || load(STATS_KEY) === 'on';
/** True once the visitor has left the start screen. */
let playing = false;
let app: App | undefined;
const flash = new Flash(ui);

function load(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null; // storage blocked by the browser
  }
}

function save(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage blocked by the browser: the setting lasts for this visit only.
  }
}

function setStats(visible: boolean): void {
  statsVisible = visible;
  save(STATS_KEY, visible ? 'on' : 'off');
  app?.showStats(visible);
}

/** Starts the app; when the device is lost, rebuilds the device and every GPU resource. */
async function start(retries: number): Promise<void> {
  const gpu = await initGpu();
  if (!gpu.ok) {
    canvas.hidden = true;
    showFallback(ui, gpu.reason);
    return;
  }

  const recommended = detectPreset({
    vendor: gpu.info.vendor,
    fallback: gpu.info.isFallbackAdapter,
    touch: matchMedia('(pointer: coarse)').matches,
  });
  preset ??= recommended;
  const adapter = describeAdapter(gpu.adapter);
  if (query.has('gpuinfo')) showReport(ui, 'GPU', adapter, 'dunas-gpu.json');

  const current = new App(canvas, gpu.device, ui, PRESETS[preset], bench, await loadSkyMlp(location.search));
  app = current;
  await current.init();
  current.showStats(statsVisible);
  current.start();
  // Finding every relic ends the walk in a flash of white. A new walk is made ready behind it,
  // and the white lifts over the start screen.
  current.onFaint = (white) => flash.show(white);
  current.onEnd = () => {
    playing = false;
    document.exitPointerLock?.();
    current.destroy();
    gpu.device.destroy();
    void start(3).then(() => flash.lift());
  };

  if (bench) {
    const run = preset;
    void bench.finished.then((summary) => {
      const report = {
        date: new Date().toISOString(),
        userAgent: navigator.userAgent,
        preset: run,
        canvas: [canvas.width, canvas.height],
        seed: WORLD.seed,
        adapter,
        ...summary,
      };
      console.info('dunas-bench', JSON.stringify(report));
      showReport(ui, 'Benchmark', report, `dunas-bench-${run}.json`);
    });
  } else if (playing) {
    current.play();
  } else {
    showStart(ui, {
      selected: preset,
      recommended,
      stats: statsVisible,
      onSelect: (name) => {
        preset = name;
        save(PRESET_KEY, name);
        current.preset = PRESETS[name];
      },
      onStats: setStats,
      onStart: () => {
        playing = true;
        current.play();
      },
    });
  }

  void gpu.device.lost.then((info) => {
    if (info.reason === 'destroyed') return; // the walk ended: its app is already gone
    console.warn(`WebGPU device lost (${info.reason ?? 'unknown'}): ${info.message}`);
    current.destroy();
    if (retries > 0) {
      void start(retries - 1);
    } else {
      canvas.hidden = true;
      showFallback(ui, 'device-lost');
    }
  });
}

WORLD.seed = seedFromHash(location.hash) ?? WORLD.seed;
window.addEventListener('hashchange', () => location.reload());
// In the scene F toggles the frame rate; on the start screen its switch does.
window.addEventListener('keydown', (e) => {
  if (playing && e.code === 'KeyF' && !e.repeat) setStats(!statsVisible);
});
void start(3);
