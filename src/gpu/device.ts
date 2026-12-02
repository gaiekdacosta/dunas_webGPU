export type GpuFailure = 'unsupported' | 'no-adapter' | 'device-lost';

export type GpuInit = { ok: true; device: GPUDevice; info: GPUAdapterInfo; adapter: GPUAdapter } | { ok: false; reason: GpuFailure };

/** Two-step support detection: API present, then an adapter (retrying with low power). */
export async function initGpu(): Promise<GpuInit> {
  if (!navigator.gpu) return { ok: false, reason: 'unsupported' };

  const adapter =
    (await navigator.gpu.requestAdapter()) ??
    (await navigator.gpu.requestAdapter({ powerPreference: 'low-power' }));
  if (!adapter) return { ok: false, reason: 'no-adapter' };

  const requiredFeatures: GPUFeatureName[] = adapter.features.has('timestamp-query') ? ['timestamp-query'] : [];
  const device = await adapter.requestDevice({ requiredFeatures });
  device.addEventListener('uncapturederror', (event) => {
    console.error(`WebGPU error: ${event.error.message}`);
  });
  return { ok: true, device, info: adapter.info, adapter };
}
