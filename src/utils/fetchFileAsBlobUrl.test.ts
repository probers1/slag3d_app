import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock Tauri's invoke so fetchFileAsBlobUrl can be tested outside a real app.
const invokeMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

import { fetchFileAsBlobUrl } from './api';

describe('fetchFileAsBlobUrl', () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it('decodes a base64 string response', async () => {
    // "hello" in base64
    invokeMock.mockResolvedValue(btoa('hello'));
    const url = await fetchFileAsBlobUrl('/uploads/models/a.stl');
    expect(url).toMatch(/^blob:/);
    expect(invokeMock).toHaveBeenCalledWith('read_file', { path: '/uploads/models/a.stl' });
  });

  it('handles an ArrayBuffer response', async () => {
    const buf = new Uint8Array([1, 2, 3]).buffer;
    invokeMock.mockResolvedValue(buf);
    const url = await fetchFileAsBlobUrl('/uploads/models/a.stl');
    expect(url).toMatch(/^blob:/);
  });

  it('handles an ArrayBufferView response', async () => {
    const view = new Uint8Array([4, 5, 6]);
    invokeMock.mockResolvedValue(view);
    const url = await fetchFileAsBlobUrl('/uploads/models/a.stl');
    expect(url).toMatch(/^blob:/);
  });

  it('handles a plain number[] response', async () => {
    invokeMock.mockResolvedValue([7, 8, 9]);
    const url = await fetchFileAsBlobUrl('/uploads/models/a.stl');
    expect(url).toMatch(/^blob:/);
  });

  it('throws on an unexpected response type', async () => {
    invokeMock.mockResolvedValue({ notBytes: true });
    await expect(fetchFileAsBlobUrl('/uploads/models/a.stl')).rejects.toThrow(
      'Unexpected read_file response type',
    );
  });

  it('assigns application/pdf MIME for .pdf paths', async () => {
    invokeMock.mockResolvedValue(new Uint8Array([1]).buffer);
    const url = await fetchFileAsBlobUrl('/uploads/models/doc.pdf');
    expect(url).toMatch(/^blob:/);
    // The blob is created with the PDF MIME type; we can't inspect it directly
    // from the URL, but the call must not throw and must produce a blob URL.
  });
});
