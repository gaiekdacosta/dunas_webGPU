import { renderRatio } from '../config/presets';

/** Canvas configured for a device; keeps its backing size in sync with the layout size. */
export class CanvasContext {
  readonly format = navigator.gpu.getPreferredCanvasFormat();
  private readonly context: GPUCanvasContext;

  constructor(
    readonly canvas: HTMLCanvasElement,
    private readonly device: GPUDevice,
  ) {
    this.context = canvas.getContext('webgpu')!;
    this.context.configure({ device, format: this.format, alphaMode: 'opaque' });
  }

  /** Matches the backing size to the displayed size, within a pixel budget. Returns true when it changed. */
  resize(maxPixels: number): boolean {
    const { clientWidth, clientHeight } = this.canvas;
    const ratio = renderRatio(maxPixels, clientWidth, clientHeight, window.devicePixelRatio);
    const max = this.device.limits.maxTextureDimension2D;
    const width = Math.max(1, Math.min(Math.round(clientWidth * ratio), max));
    const height = Math.max(1, Math.min(Math.round(clientHeight * ratio), max));
    if (width === this.canvas.width && height === this.canvas.height) return false;
    this.canvas.width = width;
    this.canvas.height = height;
    return true;
  }

  currentView(): GPUTextureView {
    return this.context.getCurrentTexture().createView();
  }

  destroy(): void {
    this.context.unconfigure();
  }
}
