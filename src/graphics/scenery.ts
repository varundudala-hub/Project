import * as THREE from 'three';
import { ArenaDimensions } from '../types/game';
import { Surface } from './surfaces';

type Track = <T extends { dispose: () => void }>(item: T) => T;

// Deterministic so host and guest, and every reload, see the same stadium.
function seeded(seed: number): () => number {
  return () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
}

/** Thousands of small hull details on the stand fascias and light towers, all GPU instanced. */
export function buildStadiumGreebles(
  group: THREE.Group,
  dims: ArenaDimensions,
  surface: Surface,
  track: Track,
  density: number
): void {
  const random = seeded(4242);
  const halfL = dims.length / 2;
  const halfW = dims.width / 2;
  const boxes: THREE.Matrix4[] = [];
  const pipes: THREE.Matrix4[] = [];
  const lamps: Array<{ matrix: THREE.Matrix4; color: number }> = [];
  const dummy = new THREE.Object3D();
  const compose = (x: number, y: number, z: number, sx: number, sy: number, sz: number) => {
    dummy.position.set(x, y, z);
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    return dummy.matrix.clone();
  };

  // A "face" is a vertical strip of stand fascia: along = position on the wall, depth = inward normal.
  const fascia = (axis: 'x' | 'z', fixed: number, inward: number, span: number, baseY: number) => {
    const step = 2.2 / density;
    for (let along = -span / 2; along < span / 2; along += step) {
      const put = (a: number, y: number, out: number, w: number, h: number, d: number) =>
        axis === 'x'
          ? compose(fixed + inward * out, y, a, d, h, w)
          : compose(a, y, fixed + inward * out, w, h, d);

      for (let k = 0; k < 3; k++) {
        const w = 0.3 + random() * 1.5;
        const h = 0.25 + random() * 1.1;
        const d = 0.15 + random() * 0.7;
        boxes.push(put(along + random() * step, baseY - 1.3 + random() * 2.6, d / 2, w, h, d));
      }
      if (random() > 0.45) {
        const radius = 0.07 + random() * 0.14;
        pipes.push(put(along, baseY + random() * 1.4 - 0.7, 0.75, radius, 1 + random() * 1.8, radius));
      }
      if (random() > 0.55) {
        const team = (axis === 'x' ? along : fixed) < 0 ? 0x2aa8ff : 0xff7a26;
        lamps.push({
          matrix: put(along, baseY + (random() - 0.5) * 2.4, 0.85, 0.55, 0.12, 0.12),
          color: random() > 0.82 ? 0xffffff : team,
        });
      }
    }
  };

  for (let tier = 0; tier < 3; tier++) {
    for (const side of [-1, 1]) {
      fascia('x', side * (halfW + 3 + tier * 6.5), -side, dims.length + 18, 3 + tier * 3.8);
      fascia('z', side * (halfL + 11 + tier * 6.5), -side, dims.width + 16, 6 + tier * 3.8);
    }
  }

  // Antennae, ducts and equipment boxes climbing the four floodlight towers.
  for (const tx of [-halfW - 14, halfW + 14]) {
    for (const tz of [-halfL - 12, halfL + 12]) {
      for (let i = 0; i < 70 * density; i++) {
        const face = random() > 0.5 ? 1 : -1;
        const onX = random() > 0.5;
        boxes.push(
          compose(
            tx + (onX ? face * 1.75 : (random() - 0.5) * 2.6),
            2 + random() * 40,
            tz + (onX ? (random() - 0.5) * 2.6 : face * 1.75),
            0.3 + random() * 1.1,
            0.4 + random() * 2.2,
            0.3 + random() * 1.1
          )
        );
      }
    }
  }

  const metal = track(
    new THREE.MeshStandardMaterial({
      color: 0x55708f,
      metalness: 0.9,
      roughness: 0.55,
      normalMap: surface.normalMap,
      roughnessMap: surface.roughnessMap,
      envMapIntensity: 1.4,
    })
  );
  const instanced = (
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    matrices: THREE.Matrix4[]
  ) => {
    const mesh = new THREE.InstancedMesh(track(geometry), material, matrices.length);
    matrices.forEach((matrix, i) => mesh.setMatrixAt(i, matrix));
    mesh.computeBoundingSphere();
    group.add(mesh);
    return mesh;
  };

  instanced(new THREE.BoxGeometry(1, 1, 1), metal, boxes);
  instanced(new THREE.CylinderGeometry(1, 1, 1, 8), metal, pipes);

  const lampMat = track(new THREE.MeshBasicMaterial({ color: 0xffffff }));
  const lampMesh = instanced(
    new THREE.BoxGeometry(1, 1, 1),
    lampMat,
    lamps.map((l) => l.matrix)
  );
  const color = new THREE.Color();
  lamps.forEach((lamp, i) => lampMesh.setColorAt(i, color.setHex(lamp.color).multiplyScalar(2.6)));
}

/** A displaced mountain ring that fades into the haze behind the city skyline. */
export function buildTerrain(group: THREE.Group, track: Track): void {
  const geometry = track(new THREE.RingGeometry(190, 335, 180, 24));
  geometry.rotateX(-Math.PI / 2);
  const position = geometry.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const z = position.getZ(i);
    const radius = Math.hypot(x, z);
    const angle = Math.atan2(z, x);
    const rise = THREE.MathUtils.smoothstep(radius, 195, 275);
    const ridge =
      Math.abs(Math.sin(angle * 7 + radius * 0.021)) * 22 +
      Math.abs(Math.sin(angle * 17 - radius * 0.047)) * 11 +
      Math.sin(angle * 43 + radius * 0.11) * 3.5;
    position.setY(i, rise * (8 + ridge) - 1);
  }
  geometry.computeVertexNormals();
  const material = track(
    new THREE.MeshStandardMaterial({
      color: 0x13233f,
      roughness: 0.95,
      metalness: 0.05,
      flatShading: true,
    })
  );
  group.add(new THREE.Mesh(geometry, material));
}

/** Floating dust that catches the floodlights; motion happens entirely in the vertex shader. */
export function buildAtmosphere(
  group: THREE.Group,
  dims: ArenaDimensions,
  track: Track,
  count: number
): THREE.ShaderMaterial {
  const random = seeded(77);
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    positions[i * 3] = (random() - 0.5) * (dims.width + 20);
    positions[i * 3 + 1] = random() * dims.height;
    positions[i * 3 + 2] = (random() - 0.5) * (dims.length + 20);
  }
  const geometry = track(new THREE.BufferGeometry());
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));

  const material = track(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uTime: { value: 0 } },
      vertexShader: `
        uniform float uTime;
        varying float vGlow;
        void main() {
          vec3 p = position;
          p.x += sin(uTime * 0.21 + position.z * 0.3) * 1.6;
          p.y = mod(position.y + uTime * 0.45, 34.0);
          p.z += cos(uTime * 0.17 + position.x * 0.3) * 1.6;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          vGlow = (0.55 + 0.45 * sin(uTime * 1.7 + position.x * 5.0)) * smoothstep(4.0, 14.0, -mv.z);
          gl_PointSize = clamp(130.0 / -mv.z, 1.0, 6.0);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        varying float vGlow;
        void main() {
          float d = length(gl_PointCoord - 0.5);
          gl_FragColor = vec4(vec3(0.45, 0.75, 1.0) * 1.3, smoothstep(0.5, 0.05, d) * vGlow * 0.5);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    })
  );
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  group.add(points);
  return material;
}
