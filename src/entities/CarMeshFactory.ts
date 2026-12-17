import * as THREE from 'three';
import { CarBodyId, CarCustomization, DecalId, Team, WheelStyleId } from '../types/game';

export interface BuiltCarVisuals {
  root: THREE.Group;
  chassisGroup: THREE.Group;
  wheels: THREE.Group[]; // [FL, FR, RL, RR]
  frontWheelSteerPivots: THREE.Group[]; // [FL, FR]
  thrusterGlows: THREE.Mesh[];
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

  // Subtle metallic gradient sheen
  const grad = ctx.createLinearGradient(0, 0, 512, 512);
  grad.addColorStop(0, 'rgba(255,255,255,0.12)');
  grad.addColorStop(0.5, 'rgba(255,255,255,0)');
  grad.addColorStop(1, 'rgba(0,0,0,0.22)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 512);

  ctx.fillStyle = accentHex;
  ctx.strokeStyle = accentHex;

  if (decal === 'stripes') {
    ctx.fillRect(198, 0, 44, 512);
    ctx.fillRect(270, 0, 44, 512);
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
    ctx.fillRect(0, 236, 512, 40);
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
  return tex;
}

function buildWheelMesh(
  style: WheelStyleId,
  accentColor: number,
  track: <T extends { dispose: () => void }>(d: T) => T
): THREE.Group {
  const wheelGroup = new THREE.Group();

  const tireMat = track(
    new THREE.MeshStandardMaterial({ color: 0x161922, roughness: 0.78, metalness: 0.15 })
  );
  const rimMat = track(
    new THREE.MeshStandardMaterial({ color: 0xcbd6e8, roughness: 0.25, metalness: 0.85 })
  );
  const glowMat = track(
    new THREE.MeshBasicMaterial({ color: accentColor })
  );

  // Tire
  const tireGeo = track(new THREE.CylinderGeometry(0.56, 0.56, 0.44, 20));
  tireGeo.rotateZ(Math.PI / 2);
  const tire = new THREE.Mesh(tireGeo, tireMat);
  tire.castShadow = true;
  wheelGroup.add(tire);

  // Hub rim
  const hubGeo = track(new THREE.CylinderGeometry(0.36, 0.36, 0.46, 16));
  hubGeo.rotateZ(Math.PI / 2);
  const hub = new THREE.Mesh(hubGeo, rimMat);
  wheelGroup.add(hub);

  if (style === 'neonring' || style === 'turbine') {
    const ringGeo = track(new THREE.TorusGeometry(0.37, 0.035, 8, 20));
    ringGeo.rotateY(Math.PI / 2);
    const ringL = new THREE.Mesh(ringGeo, glowMat);
    ringL.position.x = 0.23;
    wheelGroup.add(ringL);
    const ringR = new THREE.Mesh(ringGeo, glowMat);
    ringR.position.x = -0.23;
    wheelGroup.add(ringR);
  }

  const spokeCount = style === 'hexspoke' ? 6 : style === 'aeroblade' ? 4 : 5;
  const spokeGeo = track(new THREE.BoxGeometry(0.48, 0.07, 0.62));
  for (let i = 0; i < spokeCount; i++) {
    const spoke = new THREE.Mesh(spokeGeo, style === 'aeroblade' ? glowMat : rimMat);
    spoke.rotation.x = (i / spokeCount) * Math.PI;
    wheelGroup.add(spoke);
  }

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
  const bodyMat = track(
    new THREE.MeshStandardMaterial({
      map: decalTex,
      roughness: 0.28,
      metalness: 0.55,
    })
  );
  const darkMetalMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x151b26,
      roughness: 0.45,
      metalness: 0.75,
    })
  );
  const glassMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x0b1628,
      roughness: 0.08,
      metalness: 0.2,
      transmission: 0.25,
      clearcoat: 1.0,
    })
  );
  const neonMat = track(new THREE.MeshBasicMaterial({ color: accentNum }));
  const headLightMat = track(new THREE.MeshBasicMaterial({ color: 0xe6f8ff }));
  const tailLightMat = track(new THREE.MeshBasicMaterial({ color: 0xff2845 }));

  const body: CarBodyId = custom.body;

  // Main Lower Hull (forward = +Z)
  if (body === 'titan') {
    // Wide armored truck-coupe
    const baseGeo = track(new THREE.BoxGeometry(2.35, 0.74, 4.35));
    const base = new THREE.Mesh(baseGeo, bodyMat);
    base.position.set(0, 0.58, 0);
    base.castShadow = true;
    chassisGroup.add(base);

    const cabGeo = track(new THREE.BoxGeometry(1.95, 0.68, 2.05));
    const cab = new THREE.Mesh(cabGeo, glassMat);
    cab.position.set(0, 1.2, -0.25);
    cab.castShadow = true;
    chassisGroup.add(cab);

    const roofGeo = track(new THREE.BoxGeometry(1.98, 0.14, 1.75));
    const roof = new THREE.Mesh(roofGeo, bodyMat);
    roof.position.set(0, 1.54, -0.32);
    chassisGroup.add(roof);
  } else if (body === 'valkyrie') {
    // Low-slung exotic wedge supercar
    const baseGeo = track(new THREE.BoxGeometry(2.3, 0.52, 4.5));
    const base = new THREE.Mesh(baseGeo, bodyMat);
    base.position.set(0, 0.48, 0);
    base.castShadow = true;
    chassisGroup.add(base);

    const noseGeo = track(new THREE.BoxGeometry(2.15, 0.34, 1.35));
    const nose = new THREE.Mesh(noseGeo, bodyMat);
    nose.position.set(0, 0.5, 1.65);
    nose.rotation.x = 0.16;
    chassisGroup.add(nose);

    const canopyGeo = track(new THREE.BoxGeometry(1.62, 0.52, 1.95));
    const canopy = new THREE.Mesh(canopyGeo, glassMat);
    canopy.position.set(0, 0.94, -0.15);
    canopy.castShadow = true;
    chassisGroup.add(canopy);
  } else if (body === 'phantom') {
    // Sleek cyber-finned interceptor
    const baseGeo = track(new THREE.BoxGeometry(2.16, 0.58, 4.45));
    const base = new THREE.Mesh(baseGeo, bodyMat);
    base.position.set(0, 0.52, 0);
    base.castShadow = true;
    chassisGroup.add(base);

    const canopyGeo = track(new THREE.CylinderGeometry(0.66, 0.88, 1.95, 6));
    canopyGeo.rotateX(Math.PI / 2);
    const canopy = new THREE.Mesh(canopyGeo, glassMat);
    canopy.scale.set(1.15, 0.65, 1);
    canopy.position.set(0, 0.96, -0.1);
    chassisGroup.add(canopy);

    // Side cyber fins
    const finGeo = track(new THREE.BoxGeometry(0.14, 0.48, 1.5));
    [-1, 1].forEach((side) => {
      const fin = new THREE.Mesh(finGeo, neonMat);
      fin.position.set(side * 1.06, 0.9, -1.25);
      fin.rotation.z = side * -0.25;
      chassisGroup.add(fin);
    });
  } else {
    // 'interceptor' (Classic agile octane-style sport wedge)
    const baseGeo = track(new THREE.BoxGeometry(2.2, 0.62, 4.35));
    const base = new THREE.Mesh(baseGeo, bodyMat);
    base.position.set(0, 0.54, 0);
    base.castShadow = true;
    chassisGroup.add(base);

    const hoodGeo = track(new THREE.BoxGeometry(2.05, 0.32, 1.35));
    const hood = new THREE.Mesh(hoodGeo, bodyMat);
    hood.position.set(0, 0.72, 1.4);
    hood.rotation.x = 0.14;
    chassisGroup.add(hood);

    const cabGeo = track(new THREE.BoxGeometry(1.75, 0.58, 1.95));
    const cab = new THREE.Mesh(cabGeo, glassMat);
    cab.position.set(0, 1.08, -0.18);
    cab.castShadow = true;
    chassisGroup.add(cab);

    const roofGeo = track(new THREE.BoxGeometry(1.68, 0.12, 1.35));
    const roof = new THREE.Mesh(roofGeo, bodyMat);
    roof.position.set(0, 1.37, -0.25);
    chassisGroup.add(roof);
  }

  // Front Bumper & Splitter
  const splitterGeo = track(new THREE.BoxGeometry(2.28, 0.14, 0.45));
  const splitter = new THREE.Mesh(splitterGeo, darkMetalMat);
  splitter.position.set(0, 0.28, 2.15);
  chassisGroup.add(splitter);

  // Neon Underbody Side Skirts
  const skirtGeo = track(new THREE.BoxGeometry(0.1, 0.1, 3.3));
  [-1, 1].forEach((side) => {
    const skirt = new THREE.Mesh(skirtGeo, neonMat);
    skirt.position.set(side * 1.12, 0.28, 0);
    chassisGroup.add(skirt);
  });

  // Rear Spoiler Wing
  const wingWidth = body === 'titan' ? 2.1 : 2.35;
  const wingGeo = track(new THREE.BoxGeometry(wingWidth, 0.1, 0.55));
  const wing = new THREE.Mesh(wingGeo, darkMetalMat);
  wing.position.set(0, 1.38, -1.98);
  wing.rotation.x = -0.14;
  wing.castShadow = true;
  chassisGroup.add(wing);

  const strutGeo = track(new THREE.BoxGeometry(0.1, 0.55, 0.28));
  [-0.72, 0.72].forEach((sx) => {
    const strut = new THREE.Mesh(strutGeo, darkMetalMat);
    strut.position.set(sx, 1.08, -1.92);
    chassisGroup.add(strut);
  });

  // Headlights (+Z front)
  const lightGeo = track(new THREE.BoxGeometry(0.46, 0.15, 0.1));
  [-0.72, 0.72].forEach((lx) => {
    const hl = new THREE.Mesh(lightGeo, headLightMat);
    hl.position.set(lx, 0.56, 2.2);
    chassisGroup.add(hl);

    const tl = new THREE.Mesh(lightGeo, tailLightMat);
    tl.position.set(lx, 0.62, -2.2);
    chassisGroup.add(tl);
  });

  // Twin Rocket Boost Thrusters (-Z rear)
  const thrusterGeo = track(new THREE.CylinderGeometry(0.22, 0.28, 0.45, 14));
  thrusterGeo.rotateX(Math.PI / 2);
  const glowGeo = track(new THREE.CircleGeometry(0.2, 12));
  const thrusterGlows: THREE.Mesh[] = [];

  [-0.5, 0.5].forEach((tx) => {
    const nozzle = new THREE.Mesh(thrusterGeo, darkMetalMat);
    nozzle.position.set(tx, 0.52, -2.25);
    chassisGroup.add(nozzle);

    const glowMat = track(
      new THREE.MeshBasicMaterial({ color: accentNum, side: THREE.DoubleSide })
    );
    const glow = new THREE.Mesh(glowGeo, glowMat);
    glow.position.set(tx, 0.52, -2.49);
    chassisGroup.add(glow);
    thrusterGlows.push(glow);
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
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}
