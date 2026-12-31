import * as THREE from 'three';
import { ArenaDimensions } from '../types/game';

type Track = <T extends { dispose: () => void }>(item: T) => T;

/** Mown stripe index shared by the turf texture and the blades so their colours line up. */
export const MOW_STRIPES = 14;

/** Thousands of instanced grass tufts that give the pitch real depth up close. */
export function buildGrass(group: THREE.Group, dims: ArenaDimensions, track: Track): void {
  const count = 14000;
  const blades: number[] = [];
  for (let i = 0; i < 5; i++) {
    const angle = (i / 5) * Math.PI * 2;
    const cx = Math.cos(angle) * 0.14;
    const cz = Math.sin(angle) * 0.14;
    const wx = -Math.sin(angle) * 0.035;
    const wz = Math.cos(angle) * 0.035;
    const a = [cx - wx, 0, cz - wz];
    const b = [cx + wx, 0, cz + wz];
    const tip = [cx * 1.4, 0.075 + (i % 3) * 0.018, cz * 1.4];
    // Both windings, so neither side is lit as a downward-facing back face.
    blades.push(...a, ...b, ...tip, ...b, ...a, ...tip);
  }
  const geometry = track(new THREE.BufferGeometry());
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(blades, 3));
  // Point every normal up so tufts are lit like the ground they grow from.
  geometry.setAttribute(
    'normal',
    new THREE.Float32BufferAttribute(new Array(blades.length / 3).fill([0, 1, 0]).flat(), 3)
  );
  const material = track(
    new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0 })
  );
  const grass = track(new THREE.InstancedMesh(geometry, material, count));
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  const width = dims.width - 7;
  const length = dims.length - 7;
  for (let i = 0; i < count; i++) {
    const x = (Math.random() - 0.5) * width;
    const z = (Math.random() - 0.5) * length;
    dummy.position.set(x, 0, z);
    dummy.rotation.y = Math.random() * Math.PI * 2;
    dummy.scale.setScalar(0.75 + Math.random() * 0.6);
    dummy.updateMatrix();
    grass.setMatrixAt(i, dummy.matrix);
    const stripe = Math.floor((z / dims.length + 0.5) * MOW_STRIPES);
    color.setHex(stripe % 2 === 0 ? 0x2c7c46 : 0x216638);
    grass.setColorAt(i, color.multiplyScalar(0.9 + Math.random() * 0.22));
  }
  grass.computeBoundingSphere();
  grass.receiveShadow = false;
  group.add(grass);
}

interface Segment {
  wx: number;
  wz: number;
  nx: number;
  nz: number;
  span: number;
}

/**
 * Raised, striped curb stones where the pitch meets the wall ramps, plus a polished
 * coping rail on top. Kept very low so it never looks like it should block a car.
 */
export function buildCurbs(
  group: THREE.Group,
  segments: Segment[],
  track: Track
): void {
  // Cross-section: sloped faces and a flat crown, extruded along the wall.
  const profile = new THREE.Shape();
  profile.moveTo(-0.45, 0);
  profile.lineTo(-0.28, 0.09);
  profile.lineTo(0.28, 0.09);
  profile.lineTo(0.45, 0);
  profile.closePath();
  const blockLength = 1.6;
  const geometry = track(
    new THREE.ExtrudeGeometry(profile, { depth: blockLength, bevelEnabled: false })
  );
  geometry.translate(0, 0, -blockLength / 2);
  const material = track(
    new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 0.3,
      metalness: 0.1,
      clearcoat: 1,
      clearcoatRoughness: 0.08,
    })
  );

  const blocks: Array<{ matrix: THREE.Matrix4; color: number }> = [];
  const dummy = new THREE.Object3D();
  for (const seg of segments) {
    const count = Math.floor(seg.span / blockLength);
    const tx = -seg.nz;
    const tz = seg.nx;
    for (let i = 0; i < count; i++) {
      const along = (i - (count - 1) / 2) * blockLength;
      const x = seg.wx + seg.nx * 3.3 + tx * along;
      const z = seg.wz + seg.nz * 3.3 + tz * along;
      dummy.position.set(x, 0.005, z);
      dummy.rotation.y = Math.atan2(tx, tz);
      dummy.updateMatrix();
      blocks.push({
        matrix: dummy.matrix.clone(),
        color: i % 2 === 0 ? 0xe8f0ff : z < 0 ? 0x1b8cff : 0xff6b1a,
      });
    }
  }
  const curbs = track(new THREE.InstancedMesh(geometry, material, blocks.length));
  const color = new THREE.Color();
  blocks.forEach((block, i) => {
    curbs.setMatrixAt(i, block.matrix);
    curbs.setColorAt(i, color.setHex(block.color));
  });
  curbs.computeBoundingSphere();
  curbs.receiveShadow = true;
  group.add(curbs);

  const railMat = track(
    new THREE.MeshStandardMaterial({ color: 0xe8f2ff, roughness: 0.12, metalness: 1 })
  );
  for (const seg of segments) {
    const rail = new THREE.Mesh(
      track(new THREE.CylinderGeometry(0.11, 0.11, seg.span, 10)),
      railMat
    );
    rail.position.set(seg.wx + seg.nx * 0.2, 3.3, seg.wz + seg.nz * 0.2);
    rail.quaternion.setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(-seg.nz, 0, seg.nx).normalize()
    );
    group.add(rail);
  }
}
