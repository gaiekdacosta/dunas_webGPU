import { createShader } from '../gpu/resources';
import noiseWgsl from '../shaders/common/noise.wgsl?raw';
import tileNoiseWgsl from '../shaders/common/tile-noise.wgsl?raw';

/** Noise cells across the texture: it repeats every this many noise units. */
const CELLS = 32;
const SIZE = 256;
const WORKGROUP = 8;

/**
 * WGSL helper for shaders that read the detail noise: `q` is in noise units.
 * Returns r: smooth noise in about -1..1, gb: its gradient per noise unit, a: a second noise.
 */
export const DETAIL_WGSL = `
const DETAIL_CELLS = ${CELLS};
fn detail_noise(noise: texture_2d<f32>, noise_sampler: sampler, q: vec2f) -> vec4f {
  return textureSampleLevel(noise, noise_sampler, q / f32(DETAIL_CELLS), 0.0);
}
`;

/**
 * Small tiling noise texture, generated once on the GPU. Surface detail reads it
 * instead of computing noise per pixel, which is many times cheaper.
 */
export class DetailNoise {
  readonly view: GPUTextureView;
  /** Linear, repeating sampler for the texture. */
  readonly sampler: GPUSampler;
  private readonly texture: GPUTexture;

  constructor(device: GPUDevice) {
    this.texture = device.createTexture({
      label: 'detail noise',
      size: [SIZE, SIZE],
      format: 'rgba16float',
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.view = this.texture.createView();
    this.sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'repeat', addressModeV: 'repeat' });

    const pipeline = device.createComputePipeline({
      label: 'detail noise',
      layout: 'auto',
      compute: { module: createShader(device, 'detail noise', `const DETAIL_CELLS = ${CELLS};`, noiseWgsl, tileNoiseWgsl) },
    });
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass({ label: 'detail noise' });
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: this.view }] }));
    pass.dispatchWorkgroups(SIZE / WORKGROUP, SIZE / WORKGROUP);
    pass.end();
    device.queue.submit([encoder.finish()]);
  }

  destroy(): void {
    this.texture.destroy();
  }
}
