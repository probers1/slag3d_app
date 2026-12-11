import { describe, it, expect, vi } from 'vitest';

// Mock the lazy-loaded renderer so the queue can be imported without Three.js/WebGL.
vi.mock('./clientThumbnailRenderer', () => ({
  renderThumbnailInBrowser: vi.fn().mockResolvedValue(true),
}));

import { enqueueRender, getQueueDepth, cancelRender } from './renderQueue';

describe('renderQueue', () => {
  it('enqueues a job and reports depth', () => {
    const added = enqueueRender({ modelId: 'q1', filePath: '/a.stl' });
    expect(added).toBe(true);
    expect(getQueueDepth()).toBeGreaterThanOrEqual(1);
  });

  it('dedupes a model already queued', () => {
    enqueueRender({ modelId: 'q2', filePath: '/a.stl' });
    const added = enqueueRender({ modelId: 'q2', filePath: '/a.stl' });
    expect(added).toBe(false);
  });

  it('cancelRender removes a queued job so it can be re-added', () => {
    enqueueRender({ modelId: 'q3', filePath: '/a.stl' });
    cancelRender('q3');
    // The model was removed from the queue, so re-enqueueing must succeed.
    expect(enqueueRender({ modelId: 'q3', filePath: '/a.stl' })).toBe(true);
  });
});
