export interface AdapterReport {
  vendor: string;
  architecture: string;
  device: string;
  description: string;
  fallback: boolean;
  features: string[];
  limits: Record<string, number>;
}

/** What the browser exposes of the GPU, as plain data that can be compared across machines. */
export function describeAdapter(adapter: GPUAdapter): AdapterReport {
  const { vendor, architecture, device, description, isFallbackAdapter } = adapter.info;
  const limits: Record<string, number> = {};
  // WebIDL attributes are enumerable getters on the prototype, so `for...in` reaches them all.
  for (const name in adapter.limits) limits[name] = adapter.limits[name as keyof GPUSupportedLimits] as number;
  return { vendor, architecture, device, description, fallback: isFallbackAdapter, features: [...adapter.features].sort(), limits };
}
