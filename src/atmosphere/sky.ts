import { DUST_WGSL } from '../config/world';
import type { Profiler } from '../gpu/profiler';
import { createShader } from '../gpu/resources';
import type { NeuralMode } from '../neural/sky-mlp';
import frameWgsl from '../shaders/common/frame.wgsl?raw';
import ambientWgsl from '../shaders/sky/ambient.wgsl?raw';
import atmosphereWgsl from '../shaders/sky/atmosphere.wgsl?raw';
import multiscatterWgsl from '../shaders/sky/multiscatter.wgsl?raw';
import skyMlpWgsl from '../shaders/sky/sky-mlp.wgsl?raw';
import skyviewMlpUniformWgsl from '../shaders/sky/skyview-mlp-uniform.wgsl?raw';
import skyviewMlpWorkgroupWgsl from '../shaders/sky/skyview-mlp-workgroup.wgsl?raw';
import skyviewMlpWgsl from '../shaders/sky/skyview-mlp.wgsl?raw';
import skyviewWgsl from '../shaders/sky/skyview.wgsl?raw';
import transmittanceWgsl from '../shaders/sky/transmittance.wgsl?raw';

/** The atmosphere model for every shader that needs it, with the dust the configuration asks for. */
export const ATMOSPHERE_WGSL = `${DUST_WGSL}\n${atmosphereWgsl}`;

const TRANSMITTANCE_SIZE = [256, 64];
const MULTISCATTER_SIZE = [32, 32];
const SKYVIEW_SIZE = [192, 104];
const WORKGROUP = 8;
/** Sun rotation (1 - cos of about 0.25 degrees) that triggers a sky refresh. */
const SUN_EPSILON = 1e-5;
/** Camera height change, in meters, that triggers a sky refresh: small, because the dust layer thins quickly with height. */
const HEIGHT_EPSILON = 4;

type Step = { pipeline: GPUComputePipeline; bindGroup: GPUBindGroup; groups: [number, number] };
type Vec3 = [number, number, number];

/**
 * The neural-sky experiment (`?neural=`): refreshes the sky-view every frame and times it as
 * `skyview`; with `mlp` the network computes it instead of the march.
 */
export interface SkyExperiment {
  mode: NeuralMode;
  profiler: Profiler;
  /** Packed weights (packWeights) and the WGSL constants for sky-mlp.wgsl. */
  mlp?: { weights: Float32Array; wgsl: string };
}

/** Whether the sun turned or the camera height changed enough since the last refresh to redo the sky LUTs. */
export function needsRefresh(last: { sun: Vec3; height: number } | undefined, sun: Vec3, height: number): boolean {
  if (!last) return true;
  const turned = 1 - (sun[0] * last.sun[0] + sun[1] * last.sun[1] + sun[2] * last.sun[2]) > SUN_EPSILON;
  return turned || Math.abs(height - last.height) >= HEIGHT_EPSILON;
}

/**
 * Physically based sky: transmittance and multiple-scattering LUTs computed once,
 * sky-view LUTs (one lit by the sun, one by the moon) and the scene light refreshed when the sun moves enough.
 */
export class Sky {
  readonly transmittanceView: GPUTextureView;
  readonly multiscatterView: GPUTextureView;
  readonly skyviewView: GPUTextureView;
  /** Sky-view LUT lit by the moon. */
  readonly moonviewView: GPUTextureView;
  /** Clamped sampler for the transmittance and multiple-scattering LUTs. */
  readonly lutSampler: GPUSampler;
  /** Sampler for the sky-view LUT: wraps around the azimuth. */
  readonly skySampler: GPUSampler;
  /** `SceneLight` (atmosphere.wgsl): ambient spherical harmonics, key light and exposure. */
  readonly lightBuffer: GPUBuffer;

  private readonly textures: GPUTexture[];
  private readonly mlpBuffer?: GPUBuffer;
  private readonly once: Step[];
  private readonly perSun: Step[];
  private last?: { sun: Vec3; height: number };

  constructor(device: GPUDevice, frameBuffer: GPUBuffer, private readonly experiment?: SkyExperiment) {
    const lut = (label: string, size: number[]) =>
      device.createTexture({
        label,
        size,
        format: 'rgba16float',
        // COPY_SRC lets the neural-sky lab (neural.html) read the LUTs back.
        usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC,
      });
    this.textures = [
      lut('transmittance lut', TRANSMITTANCE_SIZE),
      lut('multiscatter lut', MULTISCATTER_SIZE),
      lut('skyview lut', SKYVIEW_SIZE),
      lut('moon skyview lut', SKYVIEW_SIZE),
    ];
    [this.transmittanceView, this.multiscatterView, this.skyviewView, this.moonviewView] = this.textures.map((t) => t.createView());
    this.lutSampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
    this.skySampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'repeat' });
    this.lightBuffer = device.createBuffer({ label: 'scene light', size: 12 * 16, usage: GPUBufferUsage.STORAGE });

    const step = (label: string, size: number[], resources: GPUBindingResource[], ...sources: string[]): Step => {
      const pipeline = device.createComputePipeline({
        label,
        layout: 'auto',
        compute: { module: createShader(device, label, ...sources) },
      });
      const bindGroup = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: resources.map((resource, binding) => ({ binding, resource })),
      });
      return { pipeline, bindGroup, groups: [Math.ceil(size[0] / WORKGROUP), Math.ceil(size[1] / WORKGROUP)] };
    };
    const frame = { buffer: frameBuffer };

    this.once = [
      step('sky transmittance', TRANSMITTANCE_SIZE, [this.transmittanceView], ATMOSPHERE_WGSL, transmittanceWgsl),
      step(
        'sky multiscatter', MULTISCATTER_SIZE,
        [this.transmittanceView, this.lutSampler, this.multiscatterView],
        ATMOSPHERE_WGSL, multiscatterWgsl,
      ),
    ];
    const mlp = experiment?.mlp;
    if (mlp) {
      this.mlpBuffer = device.createBuffer({ label: 'sky mlp', size: mlp.weights.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      device.queue.writeBuffer(this.mlpBuffer, 0, mlp.weights);
    }
    this.perSun = [
      mlp && this.mlpBuffer
        ? step(
          'sky view mlp', SKYVIEW_SIZE,
          [frame, { buffer: this.mlpBuffer }, this.skyviewView, this.moonviewView],
          frameWgsl, ATMOSPHERE_WGSL, mlp.wgsl, skyMlpWgsl, skyviewMlpWgsl,
          experiment?.mode === 'sky-workgroup' ? skyviewMlpWorkgroupWgsl : skyviewMlpUniformWgsl,
        )
        : step(
          'sky view', SKYVIEW_SIZE,
          [frame, this.transmittanceView, this.multiscatterView, this.lutSampler, this.skyviewView, this.moonviewView],
          frameWgsl, ATMOSPHERE_WGSL, skyviewWgsl,
        ),
      step(
        'sky ambient', [1, 1],
        [frame, this.transmittanceView, this.skyviewView, this.lutSampler, this.skySampler, { buffer: this.lightBuffer }, this.moonviewView],
        frameWgsl, ATMOSPHERE_WGSL, ambientWgsl,
      ),
    ];
  }

  /** The sun-lit sky-view LUT itself, for reading it back. */
  get skyviewTexture(): GPUTexture {
    return this.textures[2];
  }

  /** Compute step: refreshes the LUTs that depend on the sun and the camera height. */
  encodeCompute(encoder: GPUCommandEncoder, sun: Vec3, cameraHeight: number): void {
    if (!this.experiment && !needsRefresh(this.last, sun, cameraHeight)) return;

    const steps = this.last ? this.perSun : [...this.once, ...this.perSun];
    for (const step of steps) {
      const { pipeline, bindGroup, groups } = step;
      const timestampWrites = step === this.perSun[0] ? this.experiment?.profiler.writes('skyview') : undefined;
      // One pass per LUT: each one reads the texture the previous one wrote.
      const pass = encoder.beginComputePass({ label: pipeline.label, timestampWrites });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bindGroup);
      pass.dispatchWorkgroups(groups[0], groups[1]);
      pass.end();
    }
    this.last = { sun, height: cameraHeight };
  }

  destroy(): void {
    for (const texture of this.textures) texture.destroy();
    this.lightBuffer.destroy();
    this.mlpBuffer?.destroy();
  }
}
