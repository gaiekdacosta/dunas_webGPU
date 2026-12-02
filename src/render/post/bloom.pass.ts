import { BLOOM_LEVELS, createShader, TARGET_FORMATS, type RenderTargets } from '../../gpu/resources';
import bloomWgsl from '../../shaders/post/bloom.wgsl?raw';
import type { FrameContext, Pass } from '../pass';

/**
 * Bloom: blurs the anti-aliased scene through a chain of half-size levels and
 * accumulates them back up into the first level, which the tone mapping pass adds in.
 */
export class BloomPass implements Pass {
  private device!: GPUDevice;
  private down!: GPURenderPipeline;
  private up!: GPURenderPipeline;
  private sampler!: GPUSampler;
  private boundTargets?: RenderTargets;
  private levelViews: GPUTextureView[] = [];
  /** Reads the scene: one per history texture. */
  private sceneGroups: GPUBindGroup[] = [];
  /** `downGroups[i]` and `upGroups[i]` read level i. */
  private downGroups: GPUBindGroup[] = [];
  private upGroups: GPUBindGroup[] = [];

  init(device: GPUDevice): void {
    this.device = device;
    this.sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
    const module = createShader(device, 'bloom', bloomWgsl);
    const pipeline = (entryPoint: string, blend?: GPUBlendState) =>
      device.createRenderPipeline({
        label: `bloom ${entryPoint}`,
        layout: 'auto',
        vertex: { module },
        fragment: { module, entryPoint, targets: [{ format: TARGET_FORMATS.hdr, blend }] },
      });
    this.down = pipeline('downsample');
    const add: GPUBlendComponent = { srcFactor: 'one', dstFactor: 'one' };
    this.up = pipeline('upsample', { color: add, alpha: add });
  }

  encode(encoder: GPUCommandEncoder, frame: FrameContext): void {
    const { targets } = frame;
    if (this.boundTargets !== targets) {
      this.boundTargets = targets;
      const group = (pipeline: GPURenderPipeline, view: GPUTextureView) =>
        this.device.createBindGroup({
          layout: pipeline.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: view },
            { binding: 1, resource: this.sampler },
          ],
        });
      this.levelViews = Array.from({ length: BLOOM_LEVELS }, (_, i) =>
        targets.bloom.createView({ baseMipLevel: i, mipLevelCount: 1 }),
      );
      this.sceneGroups = targets.history.map((history) => group(this.down, history.createView()));
      this.downGroups = this.levelViews.map((view) => group(this.down, view));
      this.upGroups = this.levelViews.map((view) => group(this.up, view));
    }

    const draw = (pipeline: GPURenderPipeline, source: GPUBindGroup, level: number, loadOp: GPULoadOp) => {
      const pass = encoder.beginRenderPass({
        label: 'bloom',
        colorAttachments: [{ view: this.levelViews[level], loadOp, storeOp: 'store' }],
        timestampWrites: frame.profiler.writes('bloom'),
      });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, source);
      pass.draw(3);
      pass.end();
    };

    draw(this.down, this.sceneGroups[frame.frameIndex % 2], 0, 'clear');
    for (let i = 1; i < BLOOM_LEVELS; i++) draw(this.down, this.downGroups[i - 1], i, 'clear');
    for (let i = BLOOM_LEVELS - 2; i >= 0; i--) draw(this.up, this.upGroups[i + 1], i, 'load');
  }
}
