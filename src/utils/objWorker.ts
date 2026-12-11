import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';

export interface SerializedGeometry {
  kind: 'mesh' | 'line' | 'points';
  position: Float32Array;
  normal: Float32Array | null;
  uv: Float32Array | null;
  color: Float32Array | null;
}

// Typed as a DedicatedWorkerGlobalScope without pulling in the webworker lib
// (the project tsconfig uses DOM). The cast avoids Window.postMessage's
// targetOrigin requirement, which doesn't apply to worker postMessage.
const workerSelf = self as unknown as {
  addEventListener: (type: 'message', listener: (event: MessageEvent) => void) => void;
  postMessage: (message: unknown, transfer?: Transferable[]) => void;
};

workerSelf.addEventListener('message', async (event: MessageEvent) => {
  const { url } = event.data as { url: string };
  try {
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Failed to fetch OBJ: HTTP ${response.status}`);
    }
    const text = await response.text();
    const loader = new OBJLoader();
    const group = loader.parse(text);

    const geometries: SerializedGeometry[] = [];
    const transfer: Transferable[] = [];
    const seenBuffers = new Set<ArrayBuffer>();

    group.traverse((child) => {
      const obj = child as unknown as {
        isMesh?: boolean;
        isLineSegments?: boolean;
        isPoints?: boolean;
        geometry?: {
          getAttribute: (name: string) => { array: Float32Array } | undefined;
        };
      };
      const kind = obj.isMesh ? 'mesh' : obj.isLineSegments ? 'line' : obj.isPoints ? 'points' : null;
      if (!kind || !obj.geometry) return;

      const positionAttr = obj.geometry.getAttribute('position');
      if (!positionAttr) return;
      const normalAttr = obj.geometry.getAttribute('normal');
      const uvAttr = obj.geometry.getAttribute('uv');
      const colorAttr = obj.geometry.getAttribute('color');

      const position = positionAttr.array;
      const normal = normalAttr ? normalAttr.array : null;
      const uv = uvAttr ? uvAttr.array : null;
      const color = colorAttr ? colorAttr.array : null;

      // Transfer each unique backing buffer once so the main thread receives
      // the geometry without a structured-clone copy. Float32BufferAttribute
      // is always backed by a plain ArrayBuffer, so the cast is safe.
      for (const arr of [position, normal, uv, color]) {
        if (!arr) continue;
        const buffer = arr.buffer as ArrayBuffer;
        if (!seenBuffers.has(buffer)) {
          seenBuffers.add(buffer);
          transfer.push(buffer);
        }
      }
      geometries.push({ kind, position, normal, uv, color });
    });

    workerSelf.postMessage({ ok: true, geometries }, transfer);
  } catch (err) {
    workerSelf.postMessage({
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
});
