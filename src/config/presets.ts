/** A graphics quality level: what the renderer is allowed to spend. */
export interface Preset {
  /** Name and one-line summary shown on the start screen. */
  label: string;
  summary: string;
  /** Pixel budget of the rendered image; larger windows are rendered below their native size. */
  maxPixels: number;
  /** Side of each shadow cascade, in texels. */
  shadowResolution: number;
  /** Screen-space ambient occlusion. It barely shows on bare dunes, so only Ultra pays for it for now. */
  ambientOcclusion: boolean;
  /** Columns across and down the picture of the volume the air and its dust are worked out in (render/air.pass.ts). */
  airColumns: [number, number];
  /** Clouds marched at half resolution (render/lighting.pass.ts): ~0.9 ms less at 1080p, slightly softer cloud edges. */
  halfResClouds: boolean;
}

export const PRESETS = {
  low: {
    label: 'Baixo',
    summary: '540p, para gráficos integrados e celulares',
    maxPixels: 960 * 540,
    shadowResolution: 1024,
    ambientOcclusion: false,
    airColumns: [80, 48],
    halfResClouds: true,
  },
  medium: {
    label: 'Médio',
    summary: '720p, para notebooks',
    maxPixels: 1280 * 720,
    shadowResolution: 2048,
    ambientOcclusion: false,
    airColumns: [120, 68],
    halfResClouds: true,
  },
  high: {
    label: 'Alto',
    summary: '1080p, para placas de vídeo dedicadas',
    maxPixels: 1920 * 1080,
    shadowResolution: 2048,
    ambientOcclusion: false,
    airColumns: [160, 88],
    halfResClouds: false,
  },
  ultra: {
    label: 'Ultra',
    summary: 'Resolução nativa, para placas de vídeo fortes',
    maxPixels: Infinity,
    shadowResolution: 4096,
    ambientOcclusion: true,
    airColumns: [160, 88],
    halfResClouds: false,
  },
} satisfies Record<string, Preset>;

export type PresetName = keyof typeof PRESETS;

/** Rendered pixels per CSS pixel are never more than this, whatever the display. */
const MAX_PIXEL_RATIO = 2;
/** GPU vendors (as reported by the adapter) whose hardware usually handles 1080p. */
const STRONG_VENDORS = ['nvidia', 'amd', 'apple'];

/** Preset a device starts on, guessed from what the browser tells about it. Ultra is opt-in. */
export function detectPreset(gpu: { vendor: string; fallback: boolean; touch: boolean }): PresetName {
  if (gpu.fallback || gpu.touch) return 'low';
  return STRONG_VENDORS.includes(gpu.vendor) ? 'high' : 'medium';
}

/** Rendered pixels per CSS pixel: the display's own ratio, reduced to fit a pixel budget. */
export function renderRatio(maxPixels: number, cssWidth: number, cssHeight: number, devicePixelRatio: number): number {
  return Math.min(devicePixelRatio, MAX_PIXEL_RATIO, Math.sqrt(maxPixels / (cssWidth * cssHeight)));
}

/** Reads a preset name that was stored as text; null when it is not one. */
export function parsePreset(name: string | null): PresetName | null {
  return name !== null && Object.hasOwn(PRESETS, name) ? (name as PresetName) : null;
}
