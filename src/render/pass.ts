import type { Preset } from '../config/presets';
import type { Profiler } from '../gpu/profiler';
import type { RenderTargets } from '../gpu/resources';

/** What every pass receives each frame. */
export interface FrameContext {
  /** Global per-frame uniforms (`Frame` in shaders/common/frame.wgsl). */
  frameBuffer: GPUBuffer;
  targets: RenderTargets;
  /** View of the canvas texture for this frame. */
  canvasView: GPUTextureView;
  profiler: Profiler;
  /** Counts rendered frames; its parity selects the history texture being written. */
  frameIndex: number;
  /** Graphics quality in use; it can change between frames. */
  preset: Preset;
}

export interface Pass {
  init(device: GPUDevice): Promise<void> | void;
  resize?(width: number, height: number): void;
  encode(encoder: GPUCommandEncoder, frame: FrameContext): void;
  destroy?(): void;
}
