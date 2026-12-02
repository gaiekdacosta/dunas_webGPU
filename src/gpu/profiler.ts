const MAX_PASSES = 32;

/** Per-pass GPU timings through `timestamp-query`. Does nothing when the feature is missing. */
export class Profiler {
  /** Latest GPU time per label, in milliseconds; passes sharing a label are summed. */
  readonly timings = new Map<string, number>();
  /** Counts the readings that reached `timings`, so a reader can tell a new one from the last. */
  readings = 0;

  private readonly querySet?: GPUQuerySet;
  private readonly resolveBuffer?: GPUBuffer;
  private readonly readBuffer?: GPUBuffer;
  private labels: string[] = [];
  private pendingLabels: string[] | null = null;
  private copied = false;

  constructor(device: GPUDevice) {
    if (!device.features.has('timestamp-query')) return;
    const size = MAX_PASSES * 2 * 8;
    this.querySet = device.createQuerySet({ type: 'timestamp', count: MAX_PASSES * 2 });
    this.resolveBuffer = device.createBuffer({ size, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
    this.readBuffer = device.createBuffer({ size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  }

  /** Timestamp writes for a pass descriptor; undefined when profiling is unavailable. */
  writes(label: string): GPURenderPassTimestampWrites | undefined {
    if (!this.querySet || this.labels.length >= MAX_PASSES) return undefined;
    const index = this.labels.push(label) - 1;
    return { querySet: this.querySet, beginningOfPassWriteIndex: index * 2, endOfPassWriteIndex: index * 2 + 1 };
  }

  /** Call once per frame after the last pass, before finishing the encoder. */
  resolve(encoder: GPUCommandEncoder): void {
    if (!this.querySet || !this.resolveBuffer || !this.readBuffer || this.labels.length === 0) return;
    const count = this.labels.length * 2;
    encoder.resolveQuerySet(this.querySet, 0, count, this.resolveBuffer, 0);
    if (!this.pendingLabels) {
      encoder.copyBufferToBuffer(this.resolveBuffer, 0, this.readBuffer, 0, count * 8);
      this.pendingLabels = this.labels;
      this.copied = true;
    }
    this.labels = [];
  }

  /** Call after submitting the frame; reads the timings back without blocking. */
  afterSubmit(): void {
    const buffer = this.readBuffer;
    const labels = this.pendingLabels;
    if (!buffer || !labels || !this.copied) return;
    this.copied = false;
    buffer.mapAsync(GPUMapMode.READ).then(
      () => {
        const times = new BigUint64Array(buffer.getMappedRange());
        const sums = new Map<string, number>();
        labels.forEach((label, i) => sums.set(label, (sums.get(label) ?? 0) + Number(times[i * 2 + 1] - times[i * 2]) / 1e6));
        this.timings.clear(); // passes skipped this frame should not keep an old value
        for (const [label, ms] of sums) this.timings.set(label, ms);
        this.readings++;
        buffer.unmap();
        this.pendingLabels = null;
      },
      () => {
        this.pendingLabels = null; // device lost while mapping
      },
    );
  }

  destroy(): void {
    this.querySet?.destroy();
    this.resolveBuffer?.destroy();
    this.readBuffer?.destroy();
  }
}
