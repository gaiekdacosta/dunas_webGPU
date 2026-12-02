import { ATMOSPHERE_WGSL, type Sky } from '../atmosphere/sky';
import { CLOUDS_WGSL } from '../config/clouds';
import { TERRAIN } from '../config/world';
import { createShader } from '../gpu/resources';
import frameWgsl from '../shaders/common/frame.wgsl?raw';
import airWgsl from '../shaders/sky/air.wgsl?raw';
import cloudCoverWgsl from '../shaders/sky/cloud-cover.wgsl?raw';
import clipmapWgsl from '../shaders/terrain/clipmap.wgsl?raw';
import { DETAIL_WGSL, type DetailNoise } from '../world/detail';
import { TERRAIN_WGSL, type Terrain } from '../world/terrain';
import { WIND_WGSL } from '../world/wind';
import type { FrameContext, Pass } from './pass';
import type { ShadowsPass } from './shadows.pass';

/** Slices of the volume along the view. Its columns across and down the picture come from the preset. */
const SLICES = 64;
/** How far it reaches, in meters: past the mountains on the horizon. */
const REACH = 20000;
const WORKGROUP = 8;
const FORMAT = 'rgba16float';

/** For the shaders that fill the air volume and read it: how its slices are laid out along the view. */
export const AIR_WGSL = `
const AIR_SLICES = ${SLICES.toFixed(1)};
const AIR_REACH = ${REACH.toFixed(1)};
// What the finest terrain level is sure to hold to every side of the camera, in meters: a chunk and a half.
const AIR_GROUND_HELD = ${(1.5 * TERRAIN.chunkTexels * TERRAIN.baseTexel).toFixed(1)};
// Distance from the eye at which slice k of the volume ends, in meters: thin slices nearby,
// where the shadow of a dune in the dust can be told, long ones far away.
fn air_slice_end(k: f32) -> f32 {
  let s = k / AIR_SLICES;
  return AIR_REACH * s * s;
}
`;

/**
 * The air between the eye and everything in view: fills, every frame, a volume that follows
 * the camera with the light the air and its dust send to the eye and what they let through,
 * with the banks of dust that drift on the wind and the shadows of the dunes and the clouds
 * in them. The lighting pass reads it.
 */
export class AirPass implements Pass {
  /**
   * Light sent to the eye from the camera to each point of the volume, and the share of what
   * lies beyond that gets through. Replaced when the preset asks for another size.
   */
  scatterView!: GPUTextureView;
  throughView!: GPUTextureView;

  private device!: GPUDevice;
  private pipeline!: GPUComputePipeline;
  private textures: GPUTexture[] = [];
  private columns: [number, number] = [0, 0];
  private bindGroup?: GPUBindGroup;
  private boundShadowMap?: GPUTextureView;

  constructor(
    private readonly terrain: Terrain,
    private readonly sky: Sky,
    private readonly shadows: ShadowsPass,
    private readonly detail: DetailNoise,
  ) {}

  init(device: GPUDevice): void {
    this.device = device;
    this.pipeline = device.createComputePipeline({
      label: 'air',
      layout: 'auto',
      compute: { module: createShader(device, 'air', TERRAIN_WGSL, WIND_WGSL, DETAIL_WGSL, CLOUDS_WGSL, AIR_WGSL, frameWgsl, ATMOSPHERE_WGSL, clipmapWgsl, cloudCoverWgsl, airWgsl) },
    });
  }

  encode(encoder: GPUCommandEncoder, frame: FrameContext): void {
    const [across, down] = frame.preset.airColumns;
    if (across !== this.columns[0] || down !== this.columns[1]) {
      for (const texture of this.textures) texture.destroy();
      this.textures = ['air scatter', 'air through'].map((label) =>
        this.device.createTexture({
          label,
          size: [across, down, SLICES],
          dimension: '3d',
          format: FORMAT,
          usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
        }),
      );
      [this.scatterView, this.throughView] = this.textures.map((texture) => texture.createView());
      this.columns = [across, down];
      this.bindGroup = undefined;
    }
    if (!this.bindGroup || this.boundShadowMap !== this.shadows.mapView) {
      this.boundShadowMap = this.shadows.mapView;
      this.bindGroup = this.device.createBindGroup({
        layout: this.pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: frame.frameBuffer } },
          { binding: 1, resource: { buffer: this.terrain.levelBuffer } },
          { binding: 2, resource: this.terrain.heightView },
          { binding: 3, resource: this.sky.transmittanceView },
          { binding: 4, resource: this.sky.multiscatterView },
          { binding: 5, resource: this.sky.lutSampler },
          { binding: 6, resource: { buffer: this.sky.lightBuffer } },
          { binding: 7, resource: this.shadows.mapView },
          { binding: 8, resource: this.shadows.sampler },
          { binding: 9, resource: { buffer: this.shadows.uniformBuffer } },
          { binding: 10, resource: this.detail.view },
          { binding: 11, resource: this.detail.sampler },
          { binding: 12, resource: this.scatterView },
          { binding: 13, resource: this.throughView },
        ],
      });
    }
    const pass = encoder.beginComputePass({ label: 'air', timestampWrites: frame.profiler.writes('air') });
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, this.bindGroup);
    pass.dispatchWorkgroups(Math.ceil(across / WORKGROUP), Math.ceil(down / WORKGROUP));
    pass.end();
  }

  destroy(): void {
    for (const texture of this.textures) texture.destroy();
  }
}
