import { createShader, TARGET_FORMATS, type RenderTargets } from '../gpu/resources';
import frameWgsl from '../shaders/common/frame.wgsl?raw';
import fullscreenWgsl from '../shaders/common/fullscreen.wgsl?raw';
import denoiseWgsl from '../shaders/post/ao-denoise.wgsl?raw';
import gtaoWgsl from '../shaders/post/gtao.wgsl?raw';
import type { FrameContext, Pass } from './pass';

/** Screen-space ambient occlusion (GTAO) followed by a small depth-aware denoise. */
export class AoPass implements Pass {
  private device!: GPUDevice;
  private gtao!: GPURenderPipeline;
  private denoise!: GPURenderPipeline;
  private gtaoBindGroup?: GPUBindGroup;
  private denoiseBindGroup?: GPUBindGroup;
  private boundTargets?: RenderTargets;

  init(device: GPUDevice): void {
    this.device = device;
    const pipeline = (label: string, ...sources: string[]) => {
      const module = createShader(device, label, ...sources);
      return device.createRenderPipeline({
        label,
        layout: 'auto',
        vertex: { module },
        fragment: { module, targets: [{ format: TARGET_FORMATS.ao }] },
      });
    };
    this.gtao = pipeline('gtao', frameWgsl, fullscreenWgsl, gtaoWgsl);
    this.denoise = pipeline('ao denoise', fullscreenWgsl, denoiseWgsl);
  }

  encode(encoder: GPUCommandEncoder, frame: FrameContext): void {
    const { targets } = frame;
    if (!frame.preset.ambientOcclusion) {
      // Nothing is occluded: the lighting pass still reads this texture.
      const view = targets.ao.createView();
      encoder.beginRenderPass({ label: 'ao off', colorAttachments: [{ view, clearValue: [1, 1, 1, 1], loadOp: 'clear', storeOp: 'store' }] }).end();
      return;
    }
    if (this.boundTargets !== targets) {
      this.boundTargets = targets;
      this.gtaoBindGroup = this.device.createBindGroup({
        layout: this.gtao.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: frame.frameBuffer } },
          { binding: 1, resource: targets.normal.createView() },
          { binding: 2, resource: targets.depth.createView() },
        ],
      });
      this.denoiseBindGroup = this.device.createBindGroup({
        layout: this.denoise.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: targets.aoNoisy.createView() },
          { binding: 1, resource: targets.depth.createView() },
        ],
      });
    }

    const draw = (label: string, pipeline: GPURenderPipeline, bindGroup: GPUBindGroup, target: GPUTexture) => {
      const pass = encoder.beginRenderPass({
        label,
        colorAttachments: [{ view: target.createView(), loadOp: 'clear', storeOp: 'store' }],
        timestampWrites: frame.profiler.writes(label),
      });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bindGroup);
      pass.draw(3);
      pass.end();
    };
    draw('gtao', this.gtao, this.gtaoBindGroup!, targets.aoNoisy);
    draw('ao blur', this.denoise, this.denoiseBindGroup!, targets.ao);
  }
}
