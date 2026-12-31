import * as THREE from 'three';
import { ArenaDimensions } from '../types/game';
import { Surface } from './surfaces';

type Track = <T extends { dispose: () => void }>(item: T) => T;

export interface CrowdUniforms {
  uTime: { value: number };
  uCheer: { value: number };
}

const ROWS = 12;
const ROW_DEPTH = 1.7;
const ROW_RISE = 1.05;
const FIRST_ROW_HEIGHT = 2.6;

interface Stand {
  /** Turns stand-local space (x = along the stand, z = away from the pitch) into world space. */
  matrix: THREE.Matrix4;
  length: number;
  teamAt: (along: number) => number;
}

function standsFor(dims: ArenaDimensions): Stand[] {
  const halfL = dims.length / 2;
  const halfW = dims.width / 2;
  const make = (
    x: number,
    z: number,
    rotation: number,
    length: number,
    teamAt: (along: number) => number
  ): Stand => ({
    matrix: new THREE.Matrix4().makeRotationY(rotation).setPosition(x, 0, z),
    length,
    teamAt,
  });
  const blue = 0x2496ff;
  const orange = 0xff7724;
  return [
    make(halfW + 4, 0, Math.PI / 2, dims.length + 10, (a) => (a > 0 ? blue : orange)),
    make(-halfW - 4, 0, -Math.PI / 2, dims.length + 10, (a) => (a < 0 ? blue : orange)),
    make(0, halfL + 12, 0, dims.width + 6, () => orange),
    make(0, -halfL - 12, Math.PI, dims.width + 6, () => blue),
  ];
}

/** Scrolling LED hoarding along the front of each stand. */
function createAdTexture(track: Track): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#050b18';
  ctx.fillRect(0, 0, 1024, 64);
  ctx.font = 'italic 900 40px sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#35e6ff';
  ctx.fillText('TURBO STRIKE  ///', 20, 34);
  ctx.fillStyle = '#ffb347';
  ctx.fillText('BOOST UP  >>>', 560, 34);
  const texture = track(new THREE.CanvasTexture(canvas));
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.anisotropy = 8;
  return texture;
}

/**
 * Raked grandstands with stepped rows, aisles, a roof canopy, railings, LED boards
 * and a GPU-animated crowd. Every repeated part is instanced.
 */
export function buildGrandstands(
  group: THREE.Group,
  dims: ArenaDimensions,
  surface: Surface,
  crowdUniforms: CrowdUniforms,
  track: Track,
  lowDetail: boolean
): THREE.CanvasTexture {
  const stands = standsFor(dims);
  const unit = track(new THREE.BoxGeometry(1, 1, 1));
  const local = new THREE.Object3D();

  const place = (
    stand: Stand,
    x: number,
    y: number,
    z: number,
    sx: number,
    sy: number,
    sz: number,
    tilt = 0
  ): THREE.Matrix4 => {
    local.position.set(x, y, z);
    local.rotation.set(tilt, 0, 0);
    local.scale.set(sx, sy, sz);
    local.updateMatrix();
    return new THREE.Matrix4().multiplyMatrices(stand.matrix, local.matrix);
  };

  const addBoxes = (matrices: THREE.Matrix4[], material: THREE.Material): THREE.InstancedMesh => {
    const mesh = track(new THREE.InstancedMesh(unit, material, matrices.length));
    matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
    mesh.computeBoundingSphere();
    group.add(mesh);
    return mesh;
  };

  const concrete = track(
    new THREE.MeshStandardMaterial({
      color: 0x2b3a55,
      roughness: 0.82,
      metalness: 0.25,
      normalMap: surface.normalMap,
      roughnessMap: surface.roughnessMap,
    })
  );
  const steel = track(
    new THREE.MeshStandardMaterial({ color: 0x8da2c0, roughness: 0.28, metalness: 0.95 })
  );
  const roof = track(
    new THREE.MeshStandardMaterial({ color: 0x16223a, roughness: 0.4, metalness: 0.8 })
  );
  const strip = track(new THREE.MeshBasicMaterial({ color: 0xffffff }));
  strip.color.setRGB(2.2, 2.5, 3);

  const steps: THREE.Matrix4[] = [];
  const roofs: THREE.Matrix4[] = [];
  const metalwork: THREE.Matrix4[] = [];
  const lights: THREE.Matrix4[] = [];
  const seats: Array<{ position: THREE.Vector3; color: number }> = [];
  const spacing = lowDetail ? 2.8 : 1.15;
  const backZ = ROWS * ROW_DEPTH;
  const topY = FIRST_ROW_HEIGHT + (ROWS - 1) * ROW_RISE;

  for (const stand of stands) {
    const half = stand.length / 2;
    const aisle = (x: number) => Math.abs(((x + half) % 17) - 8.5) < 1;

    for (let row = 0; row < ROWS; row++) {
      const height = FIRST_ROW_HEIGHT + row * ROW_RISE;
      const z = row * ROW_DEPTH;
      steps.push(place(stand, 0, height / 2, z, stand.length, height, ROW_DEPTH));
      for (let x = -half + 0.8; x < half - 0.5; x += spacing) {
        if (aisle(x)) continue;
        seats.push({
          position: new THREE.Vector3(x, height + 0.55, z).applyMatrix4(stand.matrix),
          color: Math.random() > 0.2 ? stand.teamAt(x) : 0xffffff,
        });
      }
      for (let x = -half + 8.5; x < half; x += 17) {
        lights.push(place(stand, x, height + 0.04, z - ROW_DEPTH / 2 + 0.1, 1.5, 0.05, 0.12));
      }
    }

    // Back wall, cantilevered roof, support columns and the light strip under its lip.
    steps.push(place(stand, 0, (topY + 6) / 2, backZ, stand.length, topY + 6, 1));
    roofs.push(place(stand, 0, topY + 6.2, backZ - 5, stand.length, 0.45, 12, -0.1));
    lights.push(place(stand, 0, topY + 5.45, backZ - 10.9, stand.length, 0.22, 0.22));
    for (let x = -half + 1; x <= half; x += 8) {
      metalwork.push(place(stand, x, topY + 3, backZ - 0.8, 0.35, 6, 0.35));
      metalwork.push(place(stand, x, topY + 5.8, backZ - 5, 0.18, 0.55, 12, -0.1));
    }

    // Front safety railing.
    for (const y of [FIRST_ROW_HEIGHT + 0.65, FIRST_ROW_HEIGHT + 1.05]) {
      metalwork.push(place(stand, 0, y, -ROW_DEPTH / 2, stand.length, 0.07, 0.07));
    }
    for (let x = -half; x <= half; x += 2.4) {
      metalwork.push(place(stand, x, FIRST_ROW_HEIGHT + 0.55, -ROW_DEPTH / 2, 0.08, 1.1, 0.08));
    }
  }

  addBoxes(steps, concrete).receiveShadow = false;
  addBoxes(roofs, roof);
  addBoxes(metalwork, steel);
  addBoxes(lights, strip);

  const adTexture = createAdTexture(track);
  for (const stand of stands) {
    const texture = track(adTexture.clone());
    texture.repeat.set(stand.length / 32, 1);
    const board = new THREE.Mesh(
      track(new THREE.PlaneGeometry(stand.length, 1.7)),
      track(new THREE.MeshBasicMaterial({ map: texture }))
    );
    board.applyMatrix4(
      place(stand, 0, FIRST_ROW_HEIGHT - 0.9, -ROW_DEPTH / 2 - 0.05, 1, 1, 1).multiply(
        new THREE.Matrix4().makeRotationY(Math.PI)
      )
    );
    board.onBeforeRender = () => {
      texture.offset.x = (performance.now() / 14000) % 1;
    };
    group.add(board);
  }

  const body = track(new THREE.CapsuleGeometry(0.3, 0.52, 2, 6));
  const fan = track(new THREE.MeshBasicMaterial({ color: 0xffffff }));
  fan.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, crowdUniforms);
    shader.vertexShader = `uniform float uTime;\nuniform float uCheer;\n${shader.vertexShader}`.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      float phase = instanceMatrix[3].x * 1.7 + instanceMatrix[3].z * 2.3;
      float jump = max(0.0, sin(uTime * mix(2.4, 14.0, uCheer) + phase));
      transformed.y += jump * mix(0.14, 0.75, uCheer);`
    );
  };
  const crowd = track(new THREE.InstancedMesh(body, fan, seats.length));
  const color = new THREE.Color();
  seats.forEach((seat, i) => {
    local.position.copy(seat.position);
    local.position.y += Math.random() * 0.18;
    local.rotation.set(0, 0, 0);
    local.scale.setScalar(0.85 + Math.random() * 0.3);
    local.updateMatrix();
    crowd.setMatrixAt(i, local.matrix);
    crowd.setColorAt(i, color.setHex(seat.color).multiplyScalar(0.22 + Math.random() * 0.6));
  });
  crowd.computeBoundingSphere();
  group.add(crowd);

  return adTexture;
}

function createGlareTexture(track: Track): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const halo = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
  halo.addColorStop(0, 'rgba(255,255,255,1)');
  halo.addColorStop(0.12, 'rgba(220,240,255,0.55)');
  halo.addColorStop(0.45, 'rgba(120,190,255,0.1)');
  halo.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, 256, 256);
  const streak = ctx.createLinearGradient(0, 0, 256, 0);
  streak.addColorStop(0, 'rgba(0,0,0,0)');
  streak.addColorStop(0.5, 'rgba(200,230,255,0.8)');
  streak.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = streak;
  ctx.fillRect(0, 126, 256, 4);
  return track(new THREE.CanvasTexture(canvas));
}

/** Four floodlight masts with lamp arrays, lens glare, light shafts and matching spot lights. */
export function buildFloodlights(
  group: THREE.Group,
  dims: ArenaDimensions,
  track: Track
): void {
  const x = dims.width / 2 + 27;
  const z = dims.length / 2 + 32;
  const height = 44;

  const steel = track(
    new THREE.MeshStandardMaterial({ color: 0x26354f, roughness: 0.35, metalness: 0.9 })
  );
  const lampMat = track(new THREE.MeshBasicMaterial({ color: 0xffffff }));
  lampMat.color.setRGB(5, 5.6, 6.5);
  const mastGeo = track(new THREE.CylinderGeometry(0.8, 1.5, height, 8));
  const headGeo = track(new THREE.BoxGeometry(13, 7, 1));
  const lampGeo = track(new THREE.CircleGeometry(0.85, 16));
  const glareMat = track(
    new THREE.SpriteMaterial({
      map: createGlareTexture(track),
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
      opacity: 0.85,
      fog: false,
    })
  );
  const beamGeo = track(new THREE.ConeGeometry(22, 80, 24, 1, true));
  beamGeo.translate(0, -40, 0);
  beamGeo.rotateX(-Math.PI / 2);
  const beamMat = track(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      vertexShader: `
        varying float vAlong;
        varying vec3 vNormalView;
        varying vec3 vView;
        void main() {
          vAlong = position.z / 80.0;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vNormalView = normalize(normalMatrix * normal);
          vView = -mv.xyz;
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        varying float vAlong;
        varying vec3 vNormalView;
        varying vec3 vView;
        void main() {
          float facing = pow(abs(dot(normalize(vNormalView), normalize(vView))), 2.0);
          float fade = pow(clamp(1.0 - vAlong, 0.0, 1.0), 1.6);
          gl_FragColor = vec4(vec3(0.45, 0.7, 1.0), facing * fade * 0.11);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    })
  );

  const columns = 5;
  const rows = 3;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const mast = new THREE.Mesh(mastGeo, steel);
      mast.position.set(sx * x, height / 2, sz * z);
      group.add(mast);

      const head = new THREE.Group();
      head.position.set(sx * x, height + 2, sz * z);
      head.lookAt(sx * 8, 0, sz * 16);
      head.add(new THREE.Mesh(headGeo, steel));

      const lamps = track(new THREE.InstancedMesh(lampGeo, lampMat, columns * rows));
      const matrix = new THREE.Matrix4();
      for (let i = 0; i < columns * rows; i++) {
        matrix.setPosition(((i % columns) - 2) * 2.4, (Math.floor(i / columns) - 1) * 2.1, 0.55);
        lamps.setMatrixAt(i, matrix);
      }
      lamps.computeBoundingSphere();
      head.add(lamps);

      const glare = new THREE.Sprite(glareMat);
      glare.position.set(0, 0, 1.6);
      glare.scale.set(26, 26, 1);
      head.add(glare);
      head.add(new THREE.Mesh(beamGeo, beamMat));
      group.add(head);
    }
  }
}
