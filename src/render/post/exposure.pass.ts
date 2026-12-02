import { BLOOM_LEVELS, createShader, type RenderTargets } from '../../gpu/resources';
import frameWgsl from '../../shaders/common/frame.wgsl?raw';
import exposureWgsl from '../../shaders/post/exposure.wgsl?raw';
import type { FrameContext, Pass } from '../pass';

/**
 * Automatic exposure: meters the frame from the smallest bloom level and keeps an
 * adapted brightness correction on the GPU, which the tone mapping pass applies.
 */
export class ExposurePass implements Pass {
  /** `Metering` buffer read by the tone mapping shader. */
  buffer!: GPUBuffer;

  private device!: GPUDevice;
  private pipeline!: GPUComputePipeline;
  private bindGroup?: GPUBindGroup;
  private boundTargets?: RenderTargets;

  init(device: GPUDevice): void {
    this.device = device;
    this.buffer = device.createBuffer({ label: 'exposure metering', size: 16, usage: GPUBufferUsage.STORAGE });
    this.pipeline = device.createComputePipeline({
      label: 'exposure',
      layout: 'auto',
      compute: { module: createShader(device, 'exposure', frameWgsl, exposureWgsl) },
    });
  }

  encode(encoder: GPUCommandEncoder, frame: FrameContext): void {
    if (this.boundTargets !== frame.targets) {
      this.boundTargets = frame.targets;
      this.bindGroup = this.device.createBindGroup({
        layout: this.pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: frame.frameBuffer } },
          { binding: 1, resource: frame.targets.bloom.createView({ baseMipLevel: BLOOM_LEVELS - 1, mipLevelCount: 1 }) },
          { binding: 2, resource: { buffer: this.buffer } },
        ],
      });
    }
    const pass = encoder.beginComputePass({ label: 'exposure' });
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, this.bindGroup);
    pass.dispatchWorkgroups(1);
    pass.end();
  }

  destroy(): void {
    this.buffer.destroy();
  }
}
