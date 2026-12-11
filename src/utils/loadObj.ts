import * as THREE from 'three';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import type { SerializedGeometry } from './objWorker';

/**
 * Load an OBJ file into a THREE.Group, parsing off the main thread via a Web
 * Worker so large files don't freeze the UI. OBJ is a text format and much
 * larger than binary STL for the same geometry, so OBJLoader.parse() can take
 * seconds on big meshes. Falls back to the main-thread OBJLoader if the worker
 * is unavailable or fails, so the viewer never breaks.
 */
export async function loadObjGroup(blobUrl: string): Promise<THREE.Group> {
  try {
    return await loadObjViaWorker(blobUrl);
  } catch (err) {
    console.warn('[SLAG3D] OBJ worker unavailable, falling back to main-thread parse:', err);
    return loadObjMainThread(blobUrl);
  }
}

function loadObjViaWorker(blobUrl: string): Promise<THREE.Group> {
  return new Promise((resolve, reject) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL('./objWorker.ts', import.meta.url), { type: 'module' });
    } catch (err) {
      reject(err);
      return;
    }

    worker.onmessage = (event: MessageEvent) => {
      const data = event.data as { ok: boolean; geometries?: SerializedGeometry[]; error?: string };
      worker.terminate();
      if (data.ok && data.geometries) {
        resolve(buildGroup(data.geometries));
      } else {
        reject(new Error(data.error ?? 'OBJ worker failed'));
      }
    };

    worker.onerror = (event: ErrorEvent) => {
      worker.terminate();
      reject(new Error(event.message || 'OBJ worker error'));
    };

    worker.postMessage({ url: blobUrl });
  });
}

function buildGroup(geometries: SerializedGeometry[]): THREE.Group {
  const group = new THREE.Group();
  for (const g of geometries) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(g.position, 3));
    if (g.normal) geometry.setAttribute('normal', new THREE.BufferAttribute(g.normal, 3));
    if (g.uv) geometry.setAttribute('uv', new THREE.BufferAttribute(g.uv, 2));
    if (g.color) geometry.setAttribute('color', new THREE.BufferAttribute(g.color, 3));
    if (!g.normal) geometry.computeVertexNormals();

    let object: THREE.Object3D;
    if (g.kind === 'mesh') {
      object = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial());
    } else if (g.kind === 'line') {
      object = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial());
    } else {
      object = new THREE.Points(geometry, new THREE.PointsMaterial({ size: 1 }));
    }
    group.add(object);
  }
  return group;
}

async function loadObjMainThread(blobUrl: string): Promise<THREE.Group> {
  const loader = new OBJLoader();
  return await loader.loadAsync(blobUrl);
}
