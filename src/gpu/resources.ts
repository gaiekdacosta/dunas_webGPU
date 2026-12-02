/** Creates a shader module from WGSL sources concatenated in order (shared code first). */
export function createShader(device: GPUDevice, label: string, ...sources: string[]): GPUShaderModule {
  return device.createShaderModule({ label, code: sources.join('\n') });
}

/** Render targets that follow the canvas size. Everything is HDR until tone mapping. */
export interface RenderTargets {
  width: number;
  height: number;
  albedo: GPUTexture;
  normal: GPUTexture;
  depth: GPUTexture;
  hdr: GPUTexture;
  /** Ambient occlusion straight out of GTAO, and after the denoise. */
  aoNoisy: GPUTexture;
  ao: GPUTexture;
  /** Anti-aliased scene color: one texture is written while the other is read as history. */
  history: [GPUTexture, GPUTexture];
  /** Bloom blur chain, one mip per level, starting at half resolution. */
  bloom: GPUTexture;
}

/** Levels of the bloom blur chain; each one is half the size of the previous. */
export const BLOOM_LEVELS = 6;

export const TARGET_FORMATS = {
  albedo: 'rgba8unorm',
  normal: 'rgba16float',
  depth: 'depth32float',
  hdr: 'rgba16float',
  ao: 'r8unorm',
} as const;

export function createRenderTargets(device: GPUDevice, width: number, height: number): RenderTargets {
  const make = (name: keyof typeof TARGET_FORMATS) =>
    device.createTexture({
      label: name,
      size: [width, height],
      format: TARGET_FORMATS[name],
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
  // Sized to a multiple of 2^(levels - 1), so every level is exactly half of the one before.
  const step = 2 ** (BLOOM_LEVELS - 1);
  const bloom = device.createTexture({
    label: 'bloom',
    size: [Math.ceil(width / 2 / step) * step, Math.ceil(height / 2 / step) * step],
    mipLevelCount: BLOOM_LEVELS,
    format: TARGET_FORMATS.hdr,
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
  });
  return {
    width,
    height,
    albedo: make('albedo'),
    normal: make('normal'),
    depth: make('depth'),
    hdr: make('hdr'),
    aoNoisy: make('ao'),
    ao: make('ao'),
    history: [make('hdr'), make('hdr')],
    bloom,
  };
}

export function destroyRenderTargets(t: RenderTargets): void {
  t.albedo.destroy();
  t.normal.destroy();
  t.depth.destroy();
  t.hdr.destroy();
  t.aoNoisy.destroy();
  t.ao.destroy();
  t.history[0].destroy();
  t.history[1].destroy();
  t.bloom.destroy();
}
