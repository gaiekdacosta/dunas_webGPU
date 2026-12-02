import { createShader, TARGET_FORMATS, type RenderTargets } from '../../gpu/resources';
import frameWgsl from '../../shaders/common/frame.wgsl?raw';
import fullscreenWgsl from '../../shaders/common/fullscreen.wgsl?raw';
import taaWgsl from '../../shaders/post/taa.wgsl?raw';
import type { ArmPass } from '../arm.pass';
import type { FrameContext, Pass } from '../pass';

/** Temporal anti-aliasing: accumulates the lit frame into one of two alternating history textures. */
export class TaaPass implements Pass {
  private device!: GPUDevice;
  private pipeline!: GPURenderPipeline;
  private sampler!: GPUSampler;
  private bindGroups: GPUBindGroup[] = [];
  private boundTargets?: RenderTargets;

  constructor(private readonly arm: ArmPass) {}

  init(device: GPUDevice): void {
    this.device = device;
    this.sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
    const module = createShader(device, 'taa', frameWgsl, fullscreenWgsl, taaWgsl);
    this.pipeline = device.createRenderPipeline({
      label: 'taa',
      layout: 'auto',
      vertex: { module },
      fragment: { module, targets: [{ format: TARGET_FORMATS.hdr }] },
    });
  }

  encode(encoder: GPUCommandEncoder, frame: FrameContext): void {
    const { targets } = frame;
    if (this.boundTargets !== targets) {
      this.boundTargets = targets;
      // One bind group per history texture read: the other one is being written.
      this.bindGroups = targets.history.map((history) =>
        this.device.createBindGroup({
          layout: this.pipeline.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: { buffer: frame.frameBuffer } },
            { binding: 1, resource: targets.hdr.createView() },
            { binding: 2, resource: history.createView() },
            { binding: 3, resource: targets.depth.createView() },
            { binding: 4, resource: this.sampler },
            { binding: 5, resource: targets.normal.createView() },
            { binding: 6, resource: { buffer: this.arm.heldBuffer } },
          ],
        }),
      );
    }

    const write = frame.frameIndex % 2;
    const pass = encoder.beginRenderPass({
      label: 'taa',
      colorAttachments: [{ view: targets.history[write].createView(), loadOp: 'clear', storeOp: 'store' }],
      timestampWrites: frame.profiler.writes('taa'),
    });
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, this.bindGroups[1 - write]);
    pass.draw(3);
    pass.end();
  }
}
