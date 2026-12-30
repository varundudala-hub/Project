import * as THREE from 'three';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CarBodyId, CarCustomization, DecalId, Team, WheelStyleId } from '../types/game';

import { createPlasmaMaterial, animatePlasma } from '../graphics/plasma';
import { createSurface } from '../graphics/surfaces';

export interface BuiltCarVisuals {
  root: THREE.Group;
  chassisGroup: THREE.Group;
  wheels: THREE.Group[]; // [FL, FR, RL, RR]
  frontWheelSteerPivots: THREE.Group[]; // [FL, FR]
  thrusterGlows: THREE.Mesh[];
  thrusterFlames: THREE.Mesh[];
  dispose: () => void;
}

function createDecalTexture(
  primaryHex: string,
  accentHex: string,
  decal: DecalId
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = primaryHex;
  ctx.fillRect(0, 0, 512, 512);

  // Metallic flake / clearcoat gradient
  const grad = ctx.createLinearGradient(0, 0, 512, 512);
  grad.addColorStop(0, 'rgba(255,255,255,0.16)');
  grad.addColorStop(0.45, 'rgba(255,255,255,0.02)');
  grad.addColorStop(1, 'rgba(0,0,0,0.28)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 512);

  ctx.fillStyle = accentHex;
  ctx.strokeStyle = accentHex;

  if (decal === 'stripes') {
    ctx.fillRect(194, 0, 44, 512);
    ctx.fillRect(274, 0, 44, 512);
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.fillRect(246, 0, 20, 512);
  } else if (decal === 'cybergrid') {
    ctx.lineWidth = 5;
    for (let i = 0; i < 512; i += 64) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, 512);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(512, i);
      ctx.stroke();
    }
    ctx.fillRect(0, 232, 512, 48);
  } else if (decal === 'apexbolt') {
    ctx.beginPath();
    ctx.moveTo(256, 20);
    ctx.lineTo(360, 230);
    ctx.lineTo(280, 230);
    ctx.lineTo(330, 490);
    ctx.lineTo(150, 260);
    ctx.lineTo(235, 260);
    ctx.closePath();
    ctx.fill();
  } else if (decal === 'flames') {
    for (let i = 0; i < 5; i++) {
      const x = 60 + i * 95;
      ctx.beginPath();
      ctx.moveTo(x, 512);
      ctx.quadraticCurveTo(x - 30, 320, x + 20, 140);
      ctx.quadraticCurveTo(x + 48, 300, x + 55, 512);
      ctx.closePath();
      ctx.fill();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function createExtrudedProfile(
  points: [number, number][],
  width: number,
  bevelSize = 0.08
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) {
    shape.lineTo(points[i][0], points[i][1]);
  }
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: width,
    bevelEnabled: true,
    bevelThickness: bevelSize,
    bevelSize,
    bevelSegments: 5,
  });
  // Extrude is along Z in shape (X=zForward, Y=yUp), rotate so shape X->+Z, extrude Z->X centered
  geo.translate(0, 0, -width / 2);
  geo.rotateY(-Math.PI / 2);
  const smooth = toCreasedNormals(geo, THREE.MathUtils.degToRad(40));
  if (smooth !== geo) geo.dispose();
  applyLiveryUVs(smooth, width);
  return smooth;
}

/** Projects the livery from above onto upward faces and keeps the flanks on the base colour. */
function applyLiveryUVs(geo: THREE.BufferGeometry, width: number): void {
  const position = geo.attributes.position as THREE.BufferAttribute;
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  for (let i = 0; i < position.count; i += 3) {
    a.fromBufferAttribute(position, i);
    b.fromBufferAttribute(position, i + 1);
    c.fromBufferAttribute(position, i + 2);
    const normal = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
    const flank = Math.abs(normal.x) > 0.7;
    [a, b, c].forEach((p, k) => {
      const v = p.z / 4.8 + 0.5;
      uv.setXY(i + k, flank ? p.y * 0.18 : p.x / width + 0.5, v);
    });
  }
}

/** Repeats one geometry at many transforms in a single draw call. */
function instanced(
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  count: number,
  place: (dummy: THREE.Object3D, index: number) => void,
  track: <T extends { dispose: () => void }>(d: T) => T
): THREE.InstancedMesh {
  const mesh = track(new THREE.InstancedMesh(geometry, material, count));
  const dummy = new THREE.Object3D();
  for (let i = 0; i < count; i++) {
    dummy.position.set(0, 0, 0);
    dummy.rotation.set(0, 0, 0);
    dummy.updateMatrix();
    place(dummy, i);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  }
  mesh.computeBoundingSphere();
  return mesh;
}

/** Fine random bumps that make the metallic base coat sparkle beneath the clearcoat. */
function createFlakeNormalMap(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = 'rgb(128,128,255)';
  ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 9000; i++) {
    const r = 128 + (Math.random() - 0.5) * 150;
    const g = 128 + (Math.random() - 0.5) * 150;
    ctx.fillStyle = `rgb(${r},${g},220)`;
    ctx.fillRect(Math.random() * 256, Math.random() * 256, 2, 2);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(3, 3);
  texture.anisotropy = 8;
  return texture;
}

function buildWheelMesh(
  style: WheelStyleId,
  accentColor: number,
  track: <T extends { dispose: () => void }>(d: T) => T
): THREE.Group {
  const wheelGroup = new THREE.Group();

  const tread = createSurface('rubber', 6, 1);
  track(tread.normalMap);
  track(tread.roughnessMap);
  const tireMat = track(
    new THREE.MeshStandardMaterial({ color: 0x12151c, roughness: 0.9, metalness: 0.18, ...tread })
  );
  const rimMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0xe4ecf8,
      roughness: 0.12,
      metalness: 1,
      clearcoat: 1,
      clearcoatRoughness: 0.04,
    })
  );
  const innerDishMat = track(
    new THREE.MeshStandardMaterial({ color: 0x1c2433, roughness: 0.35, metalness: 0.8 })
  );
  const glowMat = track(new THREE.MeshBasicMaterial({ color: accentColor }));

  // Rounded tyre carcass with an instanced tread pattern
  const profile = [
    [0.4, -0.22],
    [0.5, -0.215],
    [0.545, -0.17],
    [0.55, 0],
    [0.545, 0.17],
    [0.5, 0.215],
    [0.4, 0.22],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  const tireGeo = track(new THREE.LatheGeometry(profile, 40));
  tireGeo.rotateZ(Math.PI / 2);
  const tire = new THREE.Mesh(tireGeo, tireMat);
  tire.castShadow = true;
  wheelGroup.add(tire);

  const treadGeo = track(new THREE.BoxGeometry(0.17, 0.035, 0.07));
  wheelGroup.add(
    instanced(
      treadGeo,
      tireMat,
      48,
      (d, i) => {
        const side = i % 2 === 0 ? -1 : 1;
        const angle = (Math.floor(i / 2) / 24) * Math.PI * 2 + (side > 0 ? 0.13 : 0);
        d.position.set(side * 0.09, Math.cos(angle) * 0.553, Math.sin(angle) * 0.553);
        d.rotation.set(angle, side * 0.35, 0, 'XYZ');
      },
      track
    )
  );

  // Recessed rim dish
  const dishGeo = track(new THREE.CylinderGeometry(0.39, 0.39, 0.45, 20));
  dishGeo.rotateZ(Math.PI / 2);
  const dish = new THREE.Mesh(dishGeo, innerDishMat);
  wheelGroup.add(dish);

  // Metallic center cap
  const capGeo = track(new THREE.CylinderGeometry(0.14, 0.14, 0.49, 12));
  capGeo.rotateZ(Math.PI / 2);
  const cap = new THREE.Mesh(capGeo, rimMat);
  wheelGroup.add(cap);

  if (style === 'neonring' || style === 'turbine') {
    const ringGeo = track(new THREE.TorusGeometry(0.38, 0.032, 8, 24));
    ringGeo.rotateY(Math.PI / 2);
    const ringL = new THREE.Mesh(ringGeo, glowMat);
    ringL.position.x = 0.23;
    wheelGroup.add(ringL);
    const ringR = new THREE.Mesh(ringGeo, glowMat);
    ringR.position.x = -0.23;
    wheelGroup.add(ringR);
  }

  const spokeCount = style === 'hexspoke' ? 6 : style === 'aeroblade' ? 4 : 5;
  const spokeGeo = track(new THREE.BoxGeometry(0.47, 0.065, 0.74));
  wheelGroup.add(
    instanced(
      spokeGeo,
      style === 'aeroblade' ? glowMat : rimMat,
      spokeCount,
      (d, i) => d.rotation.set((i / spokeCount) * Math.PI, 0, 0),
      track
    )
  );

  const boltGeo = track(new THREE.CylinderGeometry(0.032, 0.032, 0.52, 6));
  boltGeo.rotateZ(Math.PI / 2);
  wheelGroup.add(
    instanced(
      boltGeo,
      innerDishMat,
      6,
      (d, i) => {
        const angle = (i / 6) * Math.PI * 2;
        d.position.set(0, Math.cos(angle) * 0.09, Math.sin(angle) * 0.09);
      },
      track
    )
  );

  const lipGeo = track(new THREE.TorusGeometry(0.405, 0.028, 8, 40));
  lipGeo.rotateY(Math.PI / 2);
  wheelGroup.add(
    instanced(lipGeo, rimMat, 2, (d, i) => d.position.set(i === 0 ? 0.222 : -0.222, 0, 0), track)
  );

  return wheelGroup;
}

export function buildCarVisuals(
  custom: CarCustomization,
  team: Team
): BuiltCarVisuals {
  const disposables: Array<{ dispose: () => void }> = [];
  const track = <T extends { dispose: () => void }>(item: T): T => {
    disposables.push(item);
    return item;
  };

  const primaryHex = team === 'blue' ? custom.bluePrimary : custom.orangePrimary;
  const accentHex = team === 'blue' ? custom.blueAccent : custom.orangeAccent;
  const accentNum = new THREE.Color(accentHex).getHex();

  const root = new THREE.Group();
  const chassisGroup = new THREE.Group();
  root.add(chassisGroup);

  const decalTex = track(createDecalTexture(primaryHex, accentHex, custom.decal));
  decalTex.anisotropy = 8;
  const flakes = track(createFlakeNormalMap());
  const bodyMat = track(
    new THREE.MeshPhysicalMaterial({
      map: decalTex,
      roughness: 0.38,
      metalness: 0.75,
      normalMap: flakes,
      normalScale: new THREE.Vector2(0.22, 0.22),
      clearcoat: 1.0,
      clearcoatRoughness: 0.02,
    })
  );
  const plating = createSurface('plating', 1.5, 1.5);
  track(plating.normalMap);
  track(plating.roughnessMap);
  const darkMetalMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x1b2230,
      roughness: 0.55,
      metalness: 0.88,
      ...plating,
    })
  );
  const glassMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x0a1a2e,
      roughness: 0.03,
      metalness: 0.9,
      clearcoat: 1.0,
      clearcoatRoughness: 0.0,
      iridescence: 0.6,
      iridescenceIOR: 1.6,
    })
  );
  const neonMat = track(new THREE.MeshBasicMaterial({ color: accentNum }));
  const headLightMat = track(new THREE.MeshBasicMaterial({ color: 0xeaf9ff }));
  const tailLightMat = track(new THREE.MeshBasicMaterial({ color: 0xff2845 }));

  const body: CarBodyId = custom.body;

  // Sculpted extruded chassis hulls (forward = +Z, X = side)
  if (body === 'titan') {
    const hullGeo = track(
      createExtrudedProfile(
        [
          [-2.2, 0.26],
          [2.2, 0.26],
          [2.25, 0.66],
          [1.65, 0.92],
          [0.95, 0.95],
          [0.35, 1.5],
          [-1.35, 1.5],
          [-1.75, 0.98],
          [-2.2, 0.9],
        ],
        2.1,
        0.09
      )
    );
    const hull = new THREE.Mesh(hullGeo, bodyMat);
    hull.castShadow = true;
    chassisGroup.add(hull);

    const glassGeo = track(
      createExtrudedProfile(
        [
          [0.85, 0.98],
          [0.32, 1.44],
          [-1.15, 1.44],
          [-1.45, 0.98],
        ],
        1.78,
        0.04
      )
    );
    chassisGroup.add(new THREE.Mesh(glassGeo, glassMat));
  } else if (body === 'valkyrie') {
    // Low-slung exotic wedge supercar
    const hullGeo = track(
      createExtrudedProfile(
        [
          [-2.25, 0.24],
          [2.3, 0.24],
          [2.32, 0.42],
          [1.1, 0.68],
          [0.2, 1.12],
          [-1.1, 1.12],
          [-2.15, 0.72],
        ],
        2.06,
        0.08
      )
    );
    const hull = new THREE.Mesh(hullGeo, bodyMat);
    hull.castShadow = true;
    chassisGroup.add(hull);

    const glassGeo = track(
      createExtrudedProfile(
        [
          [1.0, 0.72],
          [0.18, 1.14],
          [-1.05, 1.14],
          [-1.5, 0.78],
        ],
        1.54,
        0.04
      )
    );
    chassisGroup.add(new THREE.Mesh(glassGeo, glassMat));
  } else if (body === 'phantom') {
    const hullGeo = track(
      createExtrudedProfile(
        [
          [-2.2, 0.25],
          [2.28, 0.25],
          [2.26, 0.56],
          [1.15, 0.78],
          [0.15, 1.24],
          [-1.05, 1.22],
          [-2.12, 0.78],
        ],
        1.98,
        0.08
      )
    );
    const hull = new THREE.Mesh(hullGeo, bodyMat);
    hull.castShadow = true;
    chassisGroup.add(hull);

    const glassGeo = track(
      createExtrudedProfile(
        [
          [1.05, 0.78],
          [0.16, 1.26],
          [-0.98, 1.24],
          [-1.4, 0.82],
        ],
        1.52,
        0.04
      )
    );
    chassisGroup.add(new THREE.Mesh(glassGeo, glassMat));

    const finGeo = track(new THREE.BoxGeometry(0.12, 0.52, 1.55));
    [-1, 1].forEach((side) => {
      const fin = new THREE.Mesh(finGeo, neonMat);
      fin.position.set(side * 1.04, 0.92, -1.25);
      fin.rotation.z = side * -0.26;
      chassisGroup.add(fin);
    });
  } else {
    // 'interceptor' (Sculpted agile octane-style sport wedge)
    const hullGeo = track(
      createExtrudedProfile(
        [
          [-2.18, 0.25],
          [2.22, 0.25],
          [2.22, 0.58],
          [1.12, 0.82],
          [0.25, 1.32],
          [-1.05, 1.32],
          [-1.78, 0.88],
          [-2.15, 0.78],
        ],
        2.0,
        0.08
      )
    );
    const hull = new THREE.Mesh(hullGeo, bodyMat);
    hull.castShadow = true;
    chassisGroup.add(hull);

    const glassGeo = track(
      createExtrudedProfile(
        [
          [1.02, 0.84],
          [0.26, 1.34],
          [-0.98, 1.34],
          [-1.52, 0.9],
        ],
        1.64,
        0.04
      )
    );
    chassisGroup.add(new THREE.Mesh(glassGeo, glassMat));
  }

  // Front Aero Splitter & Side Air Intakes
  const splitterGeo = track(new THREE.BoxGeometry(2.28, 0.12, 0.5));
  const splitter = new THREE.Mesh(splitterGeo, darkMetalMat);
  splitter.position.set(0, 0.22, 2.15);
  chassisGroup.add(splitter);

  const intakeGeo = track(new THREE.BoxGeometry(0.18, 0.28, 1.35));
  [-1, 1].forEach((side) => {
    const intake = new THREE.Mesh(intakeGeo, darkMetalMat);
    intake.position.set(side * 1.06, 0.56, -0.2);
    chassisGroup.add(intake);
  });

  // Neon Underbody Side Skirts + Underglow Floor Strip
  const skirtGeo = track(new THREE.BoxGeometry(0.1, 0.09, 3.35));
  [-1, 1].forEach((side) => {
    const skirt = new THREE.Mesh(skirtGeo, neonMat);
    skirt.position.set(side * 1.12, 0.24, 0);
    chassisGroup.add(skirt);
  });

  // Rear Spoiler Wing
  const wingWidth = body === 'titan' ? 2.15 : 2.38;
  const wingGeo = track(new THREE.BoxGeometry(wingWidth, 0.09, 0.55));
  const wing = new THREE.Mesh(wingGeo, darkMetalMat);
  wing.position.set(0, 1.4, -1.98);
  wing.rotation.x = -0.15;
  wing.castShadow = true;
  chassisGroup.add(wing);

  const wingTipGeo = track(new THREE.BoxGeometry(0.08, 0.24, 0.6));
  [-1, 1].forEach((sx) => {
    const tip = new THREE.Mesh(wingTipGeo, neonMat);
    tip.position.set((sx * wingWidth) / 2, 1.42, -1.98);
    chassisGroup.add(tip);
  });

  const strutGeo = track(new THREE.BoxGeometry(0.1, 0.58, 0.26));
  [-0.72, 0.72].forEach((sx) => {
    const strut = new THREE.Mesh(strutGeo, darkMetalMat);
    strut.position.set(sx, 1.08, -1.92);
    chassisGroup.add(strut);
  });

  // Instanced hardware: grille slats, diffuser fins, engine-deck louvres and sill rivets
  const chromeMat = track(
    new THREE.MeshPhysicalMaterial({ color: 0xcfd9e8, metalness: 1, roughness: 0.16, clearcoat: 1 })
  );
  const slatGeo = track(new THREE.BoxGeometry(0.045, 0.2, 0.08));
  chassisGroup.add(
    instanced(slatGeo, chromeMat, 9, (d, i) => d.position.set((i - 4) * 0.095, 0.47, 2.3), track)
  );
  const finGeoRear = track(new THREE.BoxGeometry(0.05, 0.2, 0.5));
  chassisGroup.add(
    instanced(
      finGeoRear,
      darkMetalMat,
      8,
      (d, i) => d.position.set((i < 4 ? -1 : 1) * (0.78 + (i % 4) * 0.1), 0.26, -2.17),
      track
    )
  );
  const louvreGeo = track(new THREE.BoxGeometry(1.05, 0.04, 0.09));
  const deckY = { titan: 1.6, interceptor: 1.42, phantom: 1.33, valkyrie: 1.22 }[body];
  chassisGroup.add(
    instanced(
      louvreGeo,
      darkMetalMat,
      5,
      (d, i) => {
        d.position.set(0, deckY, -0.35 - i * 0.16);
        d.rotation.x = -0.25;
      },
      track
    )
  );
  const rivetGeo = track(new THREE.SphereGeometry(0.035, 8, 6));
  chassisGroup.add(
    instanced(
      rivetGeo,
      chromeMat,
      20,
      (d, i) => d.position.set(i < 10 ? -1.17 : 1.17, 0.24, -1.4 + (i % 10) * 0.31),
      track
    )
  );

  // Sleek LED Headlights & Taillights
  const lightGeo = track(new THREE.BoxGeometry(0.5, 0.12, 0.12));
  [-0.7, 0.7].forEach((lx) => {
    const hl = new THREE.Mesh(lightGeo, headLightMat);
    hl.position.set(lx, 0.5, 2.24);
    chassisGroup.add(hl);

    const tl = new THREE.Mesh(lightGeo, tailLightMat);
    tl.position.set(lx, 0.58, -2.22);
    chassisGroup.add(tl);
  });

  // Twin Rocket Boost Thrusters + Exhaust Flame Cones (-Z rear)
  const thrusterGeo = track(new THREE.CylinderGeometry(0.22, 0.29, 0.48, 16));
  thrusterGeo.rotateX(Math.PI / 2);
  const glowGeo = track(new THREE.CircleGeometry(0.2, 14));
  const flameGeo = track(new THREE.ConeGeometry(0.22, 1.35, 12));
  flameGeo.rotateX(-Math.PI / 2);
  flameGeo.translate(0, 0, -0.68);
  const flameCoreGeo = track(new THREE.ConeGeometry(0.105, 0.82, 10));
  flameCoreGeo.rotateX(-Math.PI / 2);
  flameCoreGeo.translate(0, 0, -0.42);
  const flameCoreMat = track(createPlasmaMaterial(accentNum, 0.83, true));

  const thrusterGlows: THREE.Mesh[] = [];
  const thrusterFlames: THREE.Mesh[] = [];

  [-0.5, 0.5].forEach((tx) => {
    const nozzle = new THREE.Mesh(thrusterGeo, darkMetalMat);
    nozzle.position.set(tx, 0.48, -2.26);
    chassisGroup.add(nozzle);

    const glowMat = track(
      new THREE.MeshBasicMaterial({ color: accentNum, side: THREE.DoubleSide })
    );
    const glow = new THREE.Mesh(glowGeo, glowMat);
    glow.position.set(tx, 0.48, -2.51);
    chassisGroup.add(glow);
    thrusterGlows.push(glow);

    const flameMat = track(createPlasmaMaterial(accentNum, 1.36, false));
    const flame = new THREE.Mesh(flameGeo, flameMat);
    flame.position.set(tx, 0.48, -2.5);
    flame.visible = false;
    animatePlasma(flame);
    chassisGroup.add(flame);
    thrusterFlames.push(flame);

    const flameCore = new THREE.Mesh(flameCoreGeo, flameCoreMat);
    flameCore.position.set(tx, 0.48, -2.5);
    flameCore.visible = false;
    animatePlasma(flameCore);
    chassisGroup.add(flameCore);
    thrusterFlames.push(flameCore);
  });

  // 4 Wheels [FL (+X, +Z), FR (-X, +Z), RL (+X, -Z), RR (-X, -Z)]
  const wheelOffsets: [number, number, number][] = [
    [1.18, 0.44, 1.38],
    [-1.18, 0.44, 1.38],
    [1.18, 0.44, -1.38],
    [-1.18, 0.44, -1.38],
  ];

  const wheels: THREE.Group[] = [];
  const frontWheelSteerPivots: THREE.Group[] = [];

  wheelOffsets.forEach(([wx, wy, wz], idx) => {
    const pivot = new THREE.Group();
    pivot.position.set(wx, wy, wz);
    root.add(pivot);

    const wMesh = buildWheelMesh(custom.wheels, accentNum, track);
    pivot.add(wMesh);

    wheels.push(wMesh);
    if (idx < 2) {
      frontWheelSteerPivots.push(pivot);
    }
  });

  return {
    root,
    chassisGroup,
    wheels,
    frontWheelSteerPivots,
    thrusterGlows,
    thrusterFlames,
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}
