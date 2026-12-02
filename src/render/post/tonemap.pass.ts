import { DAZE } from '../../config/waking';
import { BLOOM_LEVELS, createShader, type RenderTargets } from '../../gpu/resources';
import frameWgsl from '../../shaders/common/frame.wgsl?raw';
import fullscreenWgsl from '../../shaders/common/fullscreen.wgsl?raw';
import tonemapWgsl from '../../shaders/post/tonemap.wgsl?raw';
import type { ExposurePass } from './exposure.pass';
import type { FrameContext, Pass } from '../pass';

/** What the eyes do to the view (`Eyes` in tonemap.wgsl): wide open and clear, unless the survivor is coming to. */
export interface Eyes {
  lids: number;
  glow: number;
  blur: number;
  ghost: number;
  glare: number;
}

const DAZE_WGSL = `
const BLOOM_LEVELS = ${BLOOM_LEVELS}.0;
const DAZE_GHOST = ${DAZE.ghost};
const DAZE_LID_LIGHT = vec3f(${DAZE.lidColor.map((c) => c * DAZE.lidLight).join(', ')});
`;

/** Adds bloom to the anti-aliased HDR scene color and maps it to the canvas, as the eyes see it. */
export class TonemapPass implements Pass {
  private device!: GPUDevice;
  private eyesBuffer!: GPUBuffer;
  private readonly eyes = new Float32Array([1, 1, 0, 0, 1, 0, 0, 0]);
  private pipeline!: GPURenderPipeline;
  private sampler!: GPUSampler;
  private bindGroups: GPUBindGroup[] = [];
  private boundTargets?: RenderTargets;

  constructor(
    private readonly canvasFormat: GPUTextureFormat,
    private readonly exposure: ExposurePass,
  ) {}

  init(device: GPUDevice): void {
    this.device = device;
    this.sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
    this.eyesBuffer = device.createBuffer({ label: 'eyes', size: this.eyes.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(this.eyesBuffer, 0, this.eyes);
    const module = createShader(device, 'tonemap', DAZE_WGSL, frameWgsl, fullscreenWgsl, tonemapWgsl);
    this.pipeline = device.createRenderPipeline({
      label: 'tonemap',
      layout: 'auto',
      vertex: { module },
      fragment: { module, targets: [{ format: this.canvasFormat }] },
    });
  }

  /** Sets how the eyes see from now on. */
  see({ lids, glow, blur, ghost, glare }: Eyes): void {
    this.eyes.set([lids, glow, blur, ghost, glare]);
    this.device.queue.writeBuffer(this.eyesBuffer, 0, this.eyes);
  }

  destroy(): void {
    this.eyesBuffer.destroy();
  }

  encode(encoder: GPUCommandEncoder, frame: FrameContext): void {
    if (this.boundTargets !== frame.targets) {
      this.boundTargets = frame.targets;
      const bloom = frame.targets.bloom.createView();
      this.bindGroups = frame.targets.history.map((history) =>
        this.device.createBindGroup({
          layout: this.pipeline.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: { buffer: frame.frameBuffer } },
            { binding: 1, resource: history.createView() },
            { binding: 2, resource: bloom },
            { binding: 3, resource: this.sampler },
            { binding: 4, resource: { buffer: this.exposure.buffer } },
            { binding: 5, resource: { buffer: this.eyesBuffer } },
          ],
        }),
      );
    }

    const pass = encoder.beginRenderPass({
      label: 'tonemap',
      colorAttachments: [{ view: frame.canvasView, loadOp: 'clear', storeOp: 'store' }],
      timestampWrites: frame.profiler.writes('tonemap'),
    });
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, this.bindGroups[frame.frameIndex % 2]);
    pass.draw(3);
    pass.end();
  }
}
