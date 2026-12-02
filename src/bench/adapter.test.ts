import { describe, expect, it } from 'vitest';
import { describeAdapter } from './adapter';

describe('describeAdapter', () => {
  it('turns the adapter into plain data: identity, sorted features and every limit', () => {
    const adapter = {
      info: { vendor: 'nvidia', architecture: 'ampere', device: '', description: 'RTX', isFallbackAdapter: false },
      features: new Set(['timestamp-query', 'depth-clip-control']),
      limits: { maxTextureDimension2D: 16384, maxBindGroups: 4 },
    } as unknown as GPUAdapter;
    expect(describeAdapter(adapter)).toEqual({
      vendor: 'nvidia',
      architecture: 'ampere',
      device: '',
      description: 'RTX',
      fallback: false,
      features: ['depth-clip-control', 'timestamp-query'],
      limits: { maxTextureDimension2D: 16384, maxBindGroups: 4 },
    });
  });
});
