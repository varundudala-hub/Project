import * as THREE from 'three';

export interface Surface {
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

export type SurfaceKind = 'plating' | 'turf' | 'rubber';

const SIZE = 256;

const noise = (x: number, y: number): number => {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return n - Math.floor(n);
};

function heightAt(kind: SurfaceKind, x: number, y: number): number {
  if (kind === 'turf') {
    // Hexagon-ish tile seams with a fine grain on top.
    const seam = x % 64 < 3 || y % 64 < 3 ? -0.55 : 0;
    return seam + noise(x, y) * 0.35;
  }
  if (kind === 'rubber') {
    const tread = (x + Math.abs((y % 64) - 32)) % 32 < 9 ? -0.8 : 0;
    return tread + noise(x, y) * 0.12;
  }
  // Staggered armour plates with rivets.
  const row = Math.floor(y / 64);
  const px = (x + (row % 2) * 48) % 96;
  const py = y % 64;
  if (px < 3 || py < 3) return -1;
  const rivet = Math.hypot(Math.min(px - 3, 96 - px) - 7, Math.min(py - 3, 64 - py) - 7);
  return (rivet < 3 ? 0.7 : 0) + noise(x, y) * 0.06;
}

function toTexture(image: ImageData, repeatX: number, repeatY: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  canvas.getContext('2d')!.putImageData(image, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(repeatX, repeatY);
  texture.anisotropy = 8;
  return texture;
}

/** Builds a matching tangent-space normal map and roughness map from a procedural height field. */
export function createSurface(kind: SurfaceKind, repeatX = 1, repeatY = 1): Surface {
  const heights = new Float32Array(SIZE * SIZE);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) heights[y * SIZE + x] = heightAt(kind, x, y);
  }
  const at = (x: number, y: number): number =>
    heights[((y + SIZE) % SIZE) * SIZE + ((x + SIZE) % SIZE)];

  const normal = new ImageData(SIZE, SIZE);
  const rough = new ImageData(SIZE, SIZE);
  const n = new THREE.Vector3();
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const i = (y * SIZE + x) * 4;
      // Canvas rows run downwards while texture V runs upwards, hence the Y sign.
      n.set((at(x - 1, y) - at(x + 1, y)) * 1.6, (at(x, y + 1) - at(x, y - 1)) * 1.6, 1).normalize();
      normal.data[i] = (n.x * 0.5 + 0.5) * 255;
      normal.data[i + 1] = (n.y * 0.5 + 0.5) * 255;
      normal.data[i + 2] = (n.z * 0.5 + 0.5) * 255;
      normal.data[i + 3] = 255;

      const value = at(x, y) < -0.3 ? 245 : 170 + noise(y, x) * 60;
      rough.data[i] = rough.data[i + 1] = rough.data[i + 2] = value;
      rough.data[i + 3] = 255;
    }
  }
  return {
    normalMap: toTexture(normal, repeatX, repeatY),
    roughnessMap: toTexture(rough, repeatX, repeatY),
  };
}
