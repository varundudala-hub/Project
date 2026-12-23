import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { ArenaDimensions, Team } from '../types/game';
import { COLLISION_GROUP, makeCollisionGroups, PhysicsManager } from '../core/PhysicsManager';

export const ARENA_DIMS: ArenaDimensions = {
  length: 128,
  width: 88,
  height: 34,
  cornerRadius: 14,
  goalWidth: 22,
  goalHeight: 9.0,
  goalDepth: 9.5,
};

export class Arena {
  public readonly dims = ARENA_DIMS;
  public readonly group = new THREE.Group();
  public blueGoalSensorHandle = -1;
  public orangeGoalSensorHandle = -1;

  private spectatorMesh: THREE.InstancedMesh | null = null;
  private spectatorHeadMesh: THREE.InstancedMesh | null = null;
  private spectatorCount = 0;
  private spectatorBaseColors: THREE.Color[] = [];
  private spectatorHeadBaseColors: THREE.Color[] = [];
  private floodLights: THREE.PointLight[] = [];
  private goalFrameBlueMat!: THREE.MeshStandardMaterial;
  private goalFrameOrangeMat!: THREE.MeshStandardMaterial;
  private disposables: Array<{ dispose: () => void }> = [];

  constructor(scene: THREE.Scene, private physics: PhysicsManager) {
    this.buildVisuals();
    this.buildPhysicsColliders();
    scene.add(this.group);
  }

  private track<T extends { dispose: () => void }>(item: T): T {
    this.disposables.push(item);
    return item;
  }

  private createPitchTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 1536;
    const ctx = canvas.getContext('2d')!;

    // Natural turf gradient
    const bgGrad = ctx.createLinearGradient(0, 0, 0, canvas.height);
    bgGrad.addColorStop(0, '#286b38');
    bgGrad.addColorStop(0.5, '#347b3d');
    bgGrad.addColorStop(1, '#286b38');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Mowing stripes
    const stripes = 12;
    const stripeH = canvas.height / stripes;
    for (let i = 0; i < stripes; i++) {
      ctx.fillStyle = i % 2 === 0 ? 'rgba(190,230,150,0.08)' : 'rgba(0,35,12,0.11)';
      ctx.fillRect(0, i * stripeH, canvas.width, stripeH);
    }

    // Field border lines
    const padX = 36;
    const padY = 24;
    const fw = canvas.width - padX * 2;
    const fh = canvas.height - padY * 2;

    ctx.strokeStyle = 'rgba(245, 250, 239, 0.86)';
    ctx.lineWidth = 5;
    ctx.strokeRect(padX, padY, fw, fh);

    // Halfway line
    ctx.beginPath();
    ctx.moveTo(padX, canvas.height / 2);
    ctx.lineTo(canvas.width - padX, canvas.height / 2);
    ctx.stroke();

    // Center circle & dot
    ctx.beginPath();
    ctx.arc(canvas.width / 2, canvas.height / 2, 130, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(245, 250, 239, 0.86)';
    ctx.lineWidth = 7;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(canvas.width / 2, canvas.height / 2, 14, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(245, 250, 239, 0.9)';
    ctx.fill();

    // Blue penalty box (top = -Z)
    ctx.strokeStyle = 'rgba(245, 250, 239, 0.86)';
    ctx.lineWidth = 6;
    ctx.strokeRect(canvas.width / 2 - 210, padY, 420, 195);
    ctx.beginPath();
    ctx.arc(canvas.width / 2, padY + 195, 95, 0, Math.PI);
    ctx.stroke();

    // Orange penalty box (bottom = +Z)
    ctx.strokeStyle = 'rgba(245, 250, 239, 0.86)';
    ctx.strokeRect(canvas.width / 2 - 210, canvas.height - padY - 195, 420, 195);
    ctx.beginPath();
    ctx.arc(canvas.width / 2, canvas.height - padY - 195, 95, Math.PI, Math.PI * 2);
    ctx.stroke();

    // Team accent side bars
    ctx.fillStyle = 'rgba(27, 140, 255, 0.32)';
    ctx.fillRect(0, 0, canvas.width, padY);
    ctx.fillStyle = 'rgba(255, 107, 26, 0.32)';
    ctx.fillRect(0, canvas.height - padY, canvas.width, padY);

    const tex = new THREE.CanvasTexture(canvas);
    tex.anisotropy = 8;
    tex.colorSpace = THREE.SRGBColorSpace;
    return this.track(tex);
  }

  private createWallHexTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, 256, 256);

    ctx.strokeStyle = 'rgba(80, 210, 255, 0.34)';
    ctx.lineWidth = 2;
    const r = 32;
    const dx = r * 1.5;
    const dy = r * Math.sqrt(3);

    for (let col = -1; col < 8; col++) {
      for (let row = -1; row < 8; row++) {
        const cx = col * dx;
        const cy = row * dy + (col % 2 === 0 ? 0 : dy / 2);
        ctx.beginPath();
        for (let i = 0; i < 6; i++) {
          const a = (Math.PI / 3) * i;
          const px = cx + r * Math.cos(a);
          const py = cy + r * Math.sin(a);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.stroke();
      }
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(16, 5);
    return this.track(tex);
  }

  private buildVisuals(): void {
    const { length, width, height, goalWidth, goalHeight, goalDepth } = this.dims;
    const halfL = length / 2;
    const halfW = width / 2;

    // 1. Skybox Atmosphere Dome
    const skyGeo = this.track(new THREE.SphereGeometry(320, 32, 20));
    const skyMat = this.track(
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        uniforms: {
          topColor: { value: new THREE.Color(0x04091a) },
          midColor: { value: new THREE.Color(0x0d2147) },
          horizonColor: { value: new THREE.Color(0x162e58) },
        },
        vertexShader: `
          varying vec3 vWorldPos;
          void main() {
            vec4 wp = modelMatrix * vec4(position, 1.0);
            vWorldPos = wp.xyz;
            gl_Position = projectionMatrix * viewMatrix * wp;
          }
        `,
        fragmentShader: `
          uniform vec3 topColor;
          uniform vec3 midColor;
          uniform vec3 horizonColor;
          varying vec3 vWorldPos;
          void main() {
            float h = clamp(normalize(vWorldPos).y, 0.0, 1.0);
            vec3 col = mix(horizonColor, midColor, smoothstep(0.0, 0.35, h));
            col = mix(col, topColor, smoothstep(0.35, 0.9, h));
            gl_FragColor = vec4(col, 1.0);
          }
        `,
      })
    );
    this.group.add(new THREE.Mesh(skyGeo, skyMat));

    // Distant futuristic stadium exterior ground
    const outerFloorGeo = this.track(new THREE.CircleGeometry(280, 48));
    const outerFloorMat = this.track(
      new THREE.MeshStandardMaterial({ color: 0x060b16, roughness: 0.95, metalness: 0.1 })
    );
    const outerFloor = new THREE.Mesh(outerFloorGeo, outerFloorMat);
    outerFloor.rotation.x = -Math.PI / 2;
    outerFloor.position.y = -0.35;
    this.group.add(outerFloor);

    // 2. Playing Field Pitch
    const pitchTex = this.createPitchTexture();
    const pitchGeo = this.track(new THREE.PlaneGeometry(width, length));
    const pitchMat = this.track(
      new THREE.MeshStandardMaterial({
        map: pitchTex,
        roughness: 0.55,
        metalness: 0.12,
      })
    );
    const pitch = new THREE.Mesh(pitchGeo, pitchMat);
    pitch.rotation.x = -Math.PI / 2;
    pitch.receiveShadow = true;
    this.group.add(pitch);

    // Curved Floor-Wall Transition Apron visual strips
    const apronMat = this.track(
      new THREE.MeshStandardMaterial({
        color: 0x122238,
        roughness: 0.4,
        metalness: 0.5,
      })
    );
    const sideApronGeo = this.track(new THREE.BoxGeometry(3.8, 0.5, length - 12));
    const leftApron = new THREE.Mesh(sideApronGeo, apronMat);
    leftApron.position.set(-halfW + 1.3, 0.95, 0);
    leftApron.rotation.z = -Math.PI / 4;
    this.group.add(leftApron);

    const rightApron = new THREE.Mesh(sideApronGeo, apronMat);
    rightApron.position.set(halfW - 1.3, 0.95, 0);
    rightApron.rotation.z = Math.PI / 4;
    this.group.add(rightApron);

    // 3. Transparent Hexagonal Arena Walls
    const hexTex = this.createWallHexTexture();
    const wallMat = this.track(
      new THREE.MeshPhysicalMaterial({
        color: 0x1b6ca8,
        map: hexTex,
        transparent: true,
        opacity: 0.28,
        roughness: 0.15,
        metalness: 0.2,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );

    // Side walls
    const sideWallGeo = this.track(new THREE.PlaneGeometry(length - 20, height));
    const leftWall = new THREE.Mesh(sideWallGeo, wallMat);
    leftWall.position.set(-halfW, height / 2, 0);
    leftWall.rotation.y = Math.PI / 2;
    this.group.add(leftWall);

    const rightWall = new THREE.Mesh(sideWallGeo, wallMat);
    rightWall.position.set(halfW, height / 2, 0);
    rightWall.rotation.y = -Math.PI / 2;
    this.group.add(rightWall);

    // Corner diagonal walls
    const cornerDiagLen = Math.hypot(10, 10) + 0.4;
    const cornerGeo = this.track(new THREE.PlaneGeometry(cornerDiagLen, height));
    const cornerConfigs = [
      { x: -halfW + 5, z: -halfL + 5, ry: Math.PI / 4 },
      { x: halfW - 5, z: -halfL + 5, ry: -Math.PI / 4 },
      { x: -halfW + 5, z: halfL - 5, ry: (3 * Math.PI) / 4 },
      { x: halfW - 5, z: halfL - 5, ry: -(3 * Math.PI) / 4 },
    ];
    for (const c of cornerConfigs) {
      const m = new THREE.Mesh(cornerGeo, wallMat);
      m.position.set(c.x, height / 2, c.z);
      m.rotation.y = c.ry;
      this.group.add(m);
    }

    // End walls (around goals)
    const sideWingW = (width - 20 - goalWidth) / 2;
    const wingGeo = this.track(new THREE.PlaneGeometry(sideWingW, height));
    const topHeaderGeo = this.track(new THREE.PlaneGeometry(goalWidth, height - goalHeight));

    [-1, 1].forEach((sign) => {
      const zPos = sign * halfL;
      const rotY = sign === -1 ? 0 : Math.PI;

      const leftWing = new THREE.Mesh(wingGeo, wallMat);
      leftWing.position.set(-goalWidth / 2 - sideWingW / 2, height / 2, zPos);
      leftWing.rotation.y = rotY;
      this.group.add(leftWing);

      const rightWing = new THREE.Mesh(wingGeo, wallMat);
      rightWing.position.set(goalWidth / 2 + sideWingW / 2, height / 2, zPos);
      rightWing.rotation.y = rotY;
      this.group.add(rightWing);

      const header = new THREE.Mesh(topHeaderGeo, wallMat);
      header.position.set(0, goalHeight + (height - goalHeight) / 2, zPos);
      header.rotation.y = rotY;
      this.group.add(header);
    });

    // Overhead Dome Frame Trusses
    const trussMat = this.track(
      new THREE.MeshStandardMaterial({
        color: 0x1a263d,
        metalness: 0.75,
        roughness: 0.3,
      })
    );
    const neonRibMat = this.track(
      new THREE.MeshBasicMaterial({ color: 0x24f0ff })
    );

    const archCount = 7;
    for (let i = 0; i < archCount; i++) {
      const z = -halfL + 10 + (i / (archCount - 1)) * (length - 20);
      const archGeo = this.track(new THREE.TorusGeometry(halfW, 0.55, 8, 32, Math.PI));
      const arch = new THREE.Mesh(archGeo, trussMat);
      arch.position.set(0, height - 10, z);
      arch.scale.set(1, 0.32, 1);
      this.group.add(arch);

      if (i % 2 === 0) {
        const ribGeo = this.track(new THREE.TorusGeometry(halfW - 0.5, 0.16, 6, 32, Math.PI));
        const rib = new THREE.Mesh(ribGeo, neonRibMat);
        rib.position.set(0, height - 10, z);
        rib.scale.set(1, 0.32, 1);
        this.group.add(rib);
      }
    }

    // Glowing arena top rim border
    const topRimMatBlue = this.track(new THREE.MeshBasicMaterial({ color: 0x1b8cff }));
    const topRimMatOrange = this.track(new THREE.MeshBasicMaterial({ color: 0xff6b1a }));
    const rimBarGeo = this.track(new THREE.BoxGeometry(0.45, 0.45, length / 2));

    [-1, 1].forEach((side) => {
      const blueRim = new THREE.Mesh(rimBarGeo, topRimMatBlue);
      blueRim.position.set(side * halfW, height, -length / 4);
      this.group.add(blueRim);

      const orangeRim = new THREE.Mesh(rimBarGeo, topRimMatOrange);
      orangeRim.position.set(side * halfW, height, length / 4);
      this.group.add(orangeRim);
    });

    // 4. Goals (Blue at -Z, Orange at +Z)
    this.goalFrameBlueMat = this.track(
      new THREE.MeshStandardMaterial({
        color: 0x1b8cff,
        emissive: 0x0a4ca8,
        emissiveIntensity: 1.2,
        metalness: 0.6,
        roughness: 0.25,
      })
    );
    this.goalFrameOrangeMat = this.track(
      new THREE.MeshStandardMaterial({
        color: 0xff6b1a,
        emissive: 0xb03a06,
        emissiveIntensity: 1.2,
        metalness: 0.6,
        roughness: 0.25,
      })
    );

    this.buildGoalVisuals('blue', -halfL, -1, goalWidth, goalHeight, goalDepth);
    this.buildGoalVisuals('orange', halfL, 1, goalWidth, goalHeight, goalDepth);

    // 5. Stadium Seating Tiers & Animated Spectator Crowd
    this.buildStadiumSeating();

    // 6. Floodlights & Arena Lighting
    this.buildLighting();
  }

  private buildGoalVisuals(
    team: Team,
    zLine: number,
    dir: number,
    gw: number,
    gh: number,
    gd: number
  ): void {
    const frameMat = team === 'blue' ? this.goalFrameBlueMat : this.goalFrameOrangeMat;
    const netColor = team === 'blue' ? 0x1b8cff : 0xff6b1a;

    // Goal Posts & Crossbar
    const postGeo = this.track(new THREE.CylinderGeometry(0.45, 0.45, gh, 14));
    const leftPost = new THREE.Mesh(postGeo, frameMat);
    leftPost.position.set(-gw / 2, gh / 2, zLine);
    this.group.add(leftPost);

    const rightPost = new THREE.Mesh(postGeo, frameMat);
    rightPost.position.set(gw / 2, gh / 2, zLine);
    this.group.add(rightPost);

    const crossbarGeo = this.track(new THREE.CylinderGeometry(0.45, 0.45, gw + 0.9, 14));
    const crossbar = new THREE.Mesh(crossbarGeo, frameMat);
    crossbar.rotation.z = Math.PI / 2;
    crossbar.position.set(0, gh, zLine);
    this.group.add(crossbar);

    // Goal Net Cage
    const netMat = this.track(
      new THREE.MeshBasicMaterial({
        color: netColor,
        wireframe: true,
        transparent: true,
        opacity: 0.36,
      })
    );
    const backNetGeo = this.track(new THREE.PlaneGeometry(gw, gh, 14, 6));
    const backNet = new THREE.Mesh(backNetGeo, netMat);
    backNet.position.set(0, gh / 2, zLine + dir * gd);
    this.group.add(backNet);

    const sideNetGeo = this.track(new THREE.PlaneGeometry(gd, gh, 6, 6));
    [-1, 1].forEach((sx) => {
      const sNet = new THREE.Mesh(sideNetGeo, netMat);
      sNet.position.set((sx * gw) / 2, gh / 2, zLine + dir * (gd / 2));
      sNet.rotation.y = Math.PI / 2;
      this.group.add(sNet);
    });

    const topNetGeo = this.track(new THREE.PlaneGeometry(gw, gd, 14, 6));
    const topNet = new THREE.Mesh(topNetGeo, netMat);
    topNet.position.set(0, gh, zLine + dir * (gd / 2));
    topNet.rotation.x = Math.PI / 2;
    this.group.add(topNet);

    // Goal floor glow strip
    const floorMat = this.track(
      new THREE.MeshStandardMaterial({
        color: 0x0b1524,
        emissive: netColor,
        emissiveIntensity: 0.45,
        roughness: 0.4,
      })
    );
    const gFloorGeo = this.track(new THREE.PlaneGeometry(gw, gd));
    const gFloor = new THREE.Mesh(gFloorGeo, floorMat);
    gFloor.rotation.x = -Math.PI / 2;
    gFloor.position.set(0, 0.02, zLine + dir * (gd / 2));
    this.group.add(gFloor);
  }

  private buildStadiumSeating(): void {
    const { length, width } = this.dims;
    const halfL = length / 2;
    const halfW = width / 2;

    const standMat = this.track(
      new THREE.MeshStandardMaterial({ color: 0x0e1628, roughness: 0.85, metalness: 0.25 })
    );

    // Side grandstands (3 tiers each side)
    for (let tier = 0; tier < 3; tier++) {
      const tierGeo = this.track(new THREE.BoxGeometry(8, 3.2, length + 20));
      const y = 3 + tier * 3.8;
      const offset = halfW + 7 + tier * 6.5;

      const leftStand = new THREE.Mesh(tierGeo, standMat);
      leftStand.position.set(-offset, y, 0);
      this.group.add(leftStand);

      const rightStand = new THREE.Mesh(tierGeo, standMat);
      rightStand.position.set(offset, y, 0);
      this.group.add(rightStand);
    }

    // End stands behind goals
    for (let tier = 0; tier < 3; tier++) {
      const endGeo = this.track(new THREE.BoxGeometry(width + 18, 3.2, 8));
      const y = 6 + tier * 3.8;
      const offset = halfL + 15 + tier * 6.5;

      const blueEnd = new THREE.Mesh(endGeo, standMat);
      blueEnd.position.set(0, y, -offset);
      this.group.add(blueEnd);

      const orangeEnd = new THREE.Mesh(endGeo, standMat);
      orangeEnd.position.set(0, y, offset);
      this.group.add(orangeEnd);
    }

    // Individually colored, instanced spectators keep the packed stands lightweight.
    const bodyMat = this.track(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.88,
        vertexColors: true,
        emissive: 0x171717,
        emissiveIntensity: 0.35,
      })
    );
    const headMat = this.track(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.92,
        vertexColors: true,
        emissive: 0x17120e,
        emissiveIntensity: 0.25,
      })
    );
    const bodyGeo = this.track(new THREE.CapsuleGeometry(0.28, 0.55, 3, 6));
    const headGeo = this.track(new THREE.SphereGeometry(0.21, 8, 6));
    const maxSpecs = 2800;
    this.spectatorMesh = new THREE.InstancedMesh(bodyGeo, bodyMat, maxSpecs);
    this.spectatorHeadMesh = new THREE.InstancedMesh(headGeo, headMat, maxSpecs);

    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    const jerseyColors = [
      0x357fc0, 0x52a4dd, 0xd66c42, 0xea864a, 0x78a565, 0x9c75ae,
      0xe2dfd3, 0xcac9bd, 0x657186, 0xc74f5d,
    ];
    const skinColors = [0xf0c5a1, 0xd8a27e, 0xb97958, 0x8f5b43, 0xe7b995];
    let idx = 0;

    const addSpectator = (x: number, y: number, z: number, facing: number): void => {
      if (idx >= maxSpecs) return;
      const heightScale = 0.88 + Math.random() * 0.24;
      const depthScale = 0.88 + Math.random() * 0.24;
      const lean = (Math.random() - 0.5) * 0.14;

      dummy.position.set(x, y, z);
      dummy.rotation.set(0, facing + lean, 0);
      dummy.scale.set(depthScale, heightScale, depthScale);
      dummy.updateMatrix();
      this.spectatorMesh!.setMatrixAt(idx, dummy.matrix);

      color.setHex(jerseyColors[Math.floor(Math.random() * jerseyColors.length)]);
      this.spectatorBaseColors.push(color.clone());
      this.spectatorMesh!.setColorAt(idx, color);

      dummy.position.y = y + 0.72 * heightScale;
      dummy.scale.setScalar(0.9 + Math.random() * 0.2);
      dummy.updateMatrix();
      this.spectatorHeadMesh!.setMatrixAt(idx, dummy.matrix);

      color.setHex(skinColors[Math.floor(Math.random() * skinColors.length)]);
      this.spectatorHeadBaseColors.push(color.clone());
      this.spectatorHeadMesh!.setColorAt(idx, color);
      idx++;
    };

    const sideRows = 9;
    const sideRowGeo = this.track(new THREE.BoxGeometry(2.4, 0.55, length + 18));
    const endRowGeo = this.track(new THREE.BoxGeometry(width + 18, 0.55, 2.4));
    const seatMat = this.track(
      new THREE.MeshStandardMaterial({ color: 0x293d4d, roughness: 0.7, metalness: 0.25 })
    );

    // Rising side grandstands with a spectator on each seat.
    for (let row = 0; row < sideRows; row++) {
      const xOffset = halfW + 5.5 + row * 2.35;
      const rowY = 1.35 + row * 1.05;
      for (const side of [-1, 1]) {
        const rowPlatform = new THREE.Mesh(sideRowGeo, seatMat);
        rowPlatform.position.set(side * xOffset, rowY, 0);
        this.group.add(rowPlatform);

        for (let z = -halfL + 3; z <= halfL - 3; z += 1.6) {
          if (Math.abs(z) < 1.8) continue;
          addSpectator(
            side * (xOffset + (Math.random() - 0.5) * 0.45),
            rowY + 1.0,
            z + (Math.random() - 0.5) * 0.55,
            side < 0 ? Math.PI / 2 : -Math.PI / 2
          );
        }
      }
    }

    // End stands continue the seating bowl behind both goals.
    for (let row = 0; row < 8; row++) {
      const zOffset = halfL + 5.5 + row * 2.35;
      const rowY = 1.35 + row * 1.05;
      for (const end of [-1, 1]) {
        const rowPlatform = new THREE.Mesh(endRowGeo, seatMat);
        rowPlatform.position.set(0, rowY, end * zOffset);
        this.group.add(rowPlatform);

        for (let x = -halfW + 4; x <= halfW - 4; x += 1.7) {
          if (Math.abs(x) < 1.8) continue;
          addSpectator(
            x + (Math.random() - 0.5) * 0.55,
            rowY + 1.0,
            end * (zOffset + (Math.random() - 0.5) * 0.45),
            end < 0 ? 0 : Math.PI
          );
        }
      }
    }

    this.spectatorCount = idx;
    this.spectatorMesh.count = idx;
    this.spectatorHeadMesh.count = idx;
    this.spectatorMesh.instanceMatrix.needsUpdate = true;
    this.spectatorHeadMesh.instanceMatrix.needsUpdate = true;
    if (this.spectatorMesh.instanceColor) this.spectatorMesh.instanceColor.needsUpdate = true;
    if (this.spectatorHeadMesh.instanceColor) this.spectatorHeadMesh.instanceColor.needsUpdate = true;
    this.group.add(this.spectatorMesh, this.spectatorHeadMesh);

    // 4 Stadium Floodlight Towers
    const towerGeo = this.track(new THREE.BoxGeometry(3.2, 46, 3.2));
    const towerMat = this.track(
      new THREE.MeshStandardMaterial({ color: 0x162238, metalness: 0.7, roughness: 0.35 })
    );
    const panelGeo = this.track(new THREE.BoxGeometry(8, 3.5, 1.5));
    const panelMat = this.track(new THREE.MeshBasicMaterial({ color: 0xdff5ff }));

    const towerPositions: [number, number][] = [
      [-halfW - 14, -halfL - 12],
      [halfW + 14, -halfL - 12],
      [-halfW - 14, halfL + 12],
      [halfW + 14, halfL + 12],
    ];
    for (const [tx, tz] of towerPositions) {
      const tower = new THREE.Mesh(towerGeo, towerMat);
      tower.position.set(tx, 23, tz);
      this.group.add(tower);

      const panel = new THREE.Mesh(panelGeo, panelMat);
      panel.position.set(tx, 46, tz);
      panel.lookAt(0, 0, 0);
      this.group.add(panel);
    }
  }

  private buildLighting(): void {
    const hemi = new THREE.HemisphereLight(0x88c8ff, 0x121826, 1.15);
    this.group.add(hemi);

    const mainDir = new THREE.DirectionalLight(0xffffff, 1.9);
    mainDir.position.set(28, 65, 22);
    mainDir.castShadow = true;
    mainDir.shadow.mapSize.set(2048, 2048);
    mainDir.shadow.camera.near = 10;
    mainDir.shadow.camera.far = 180;
    mainDir.shadow.camera.left = -75;
    mainDir.shadow.camera.right = 75;
    mainDir.shadow.camera.top = 75;
    mainDir.shadow.camera.bottom = -75;
    mainDir.shadow.bias = -0.0005;
    this.group.add(mainDir);

    const blueGoalLight = new THREE.PointLight(0x1b8cff, 85, 55, 1.5);
    blueGoalLight.position.set(0, 8, -this.dims.length / 2 + 2);
    this.group.add(blueGoalLight);
    this.floodLights.push(blueGoalLight);

    const orangeGoalLight = new THREE.PointLight(0xff6b1a, 85, 55, 1.5);
    orangeGoalLight.position.set(0, 8, this.dims.length / 2 - 2);
    this.group.add(orangeGoalLight);
    this.floodLights.push(orangeGoalLight);
  }

  private addStaticBox(
    hx: number,
    hy: number,
    hz: number,
    x: number,
    y: number,
    z: number,
    rotEuler?: { x: number; y: number; z: number },
    restitution = 0.55,
    friction = 0.4
  ): RAPIER.Collider {
    const bodyDesc = RAPIER.RigidBodyDesc.fixed().setTranslation(x, y, z);
    if (rotEuler) {
      const q = new THREE.Quaternion().setFromEuler(
        new THREE.Euler(rotEuler.x, rotEuler.y, rotEuler.z)
      );
      bodyDesc.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w });
    }
    const body = this.physics.world.createRigidBody(bodyDesc);
    const colDesc = RAPIER.ColliderDesc.cuboid(hx, hy, hz)
      .setRestitution(restitution)
      .setFriction(friction)
      .setCollisionGroups(
        makeCollisionGroups(
          COLLISION_GROUP.ARENA,
          COLLISION_GROUP.CAR | COLLISION_GROUP.BALL
        )
      );
    return this.physics.world.createCollider(colDesc, body);
  }

  private buildPhysicsColliders(): void {
    const { length, width, height, goalWidth, goalHeight, goalDepth } = this.dims;
    const halfL = length / 2;
    const halfW = width / 2;
    const wallT = 2.0;

    // Main pitch floor (extends into goal floor as well)
    this.addStaticBox(halfW + 10, 1.0, halfL + goalDepth + 4, 0, -1.0, 0, undefined, 0.55, 0.65);

    // Ceiling
    this.addStaticBox(halfW + 10, 1.0, halfL + 10, 0, height + 1.0, 0, undefined, 0.6, 0.3);

    // Side walls
    this.addStaticBox(wallT, height / 2 + 2, halfL, -halfW - wallT, height / 2, 0, undefined, 0.65, 0.2);
    this.addStaticBox(wallT, height / 2 + 2, halfL, halfW + wallT, height / 2, 0, undefined, 0.65, 0.2);

    // Curved / 45-degree floor-to-wall ramps along side walls (lets cars drive smoothly up walls!)
    this.addStaticBox(2.2, 0.5, halfL - 8, -halfW + 1.1, 1.0, 0, { x: 0, y: 0, z: -Math.PI / 4 }, 0.45, 0.6);
    this.addStaticBox(2.2, 0.5, halfL - 8, halfW - 1.1, 1.0, 0, { x: 0, y: 0, z: Math.PI / 4 }, 0.45, 0.6);

    // Diagonal corner bevel walls
    const cornerDiagHalf = 7.6;
    this.addStaticBox(wallT, height / 2 + 2, cornerDiagHalf, -halfW + 4.2, height / 2, -halfL + 4.2, {
      x: 0,
      y: Math.PI / 4,
      z: 0,
    });
    this.addStaticBox(wallT, height / 2 + 2, cornerDiagHalf, halfW - 4.2, height / 2, -halfL + 4.2, {
      x: 0,
      y: -Math.PI / 4,
      z: 0,
    });
    this.addStaticBox(wallT, height / 2 + 2, cornerDiagHalf, -halfW + 4.2, height / 2, halfL - 4.2, {
      x: 0,
      y: -Math.PI / 4,
      z: 0,
    });
    this.addStaticBox(wallT, height / 2 + 2, cornerDiagHalf, halfW - 4.2, height / 2, halfL - 4.2, {
      x: 0,
      y: Math.PI / 4,
      z: 0,
    });

    // End walls around goal openings
    const wingHalfW = (width - goalWidth) / 4;
    const wingCenterX = goalWidth / 2 + wingHalfW;
    const headerHeight = height - goalHeight;

    [-1, 1].forEach((sign) => {
      const zWall = sign * (halfL + wallT);

      // Left & right back walls
      this.addStaticBox(wingHalfW, height / 2 + 2, wallT, -wingCenterX, height / 2, zWall, undefined, 0.65, 0.2);
      this.addStaticBox(wingHalfW, height / 2 + 2, wallT, wingCenterX, height / 2, zWall, undefined, 0.65, 0.2);

      // Header above goal
      this.addStaticBox(
        goalWidth / 2 + 1,
        headerHeight / 2,
        wallT,
        0,
        goalHeight + headerHeight / 2,
        zWall,
        undefined,
        0.65,
        0.2
      );

      // Goal box interior (left side, right side, back wall, ceiling)
      const gMidZ = sign * (halfL + goalDepth / 2);
      this.addStaticBox(1.0, goalHeight / 2 + 0.5, goalDepth / 2 + 1, -goalWidth / 2 - 1.0, goalHeight / 2, gMidZ);
      this.addStaticBox(1.0, goalHeight / 2 + 0.5, goalDepth / 2 + 1, goalWidth / 2 + 1.0, goalHeight / 2, gMidZ);
      this.addStaticBox(goalWidth / 2 + 1, goalHeight / 2 + 0.5, 1.0, 0, goalHeight / 2, sign * (halfL + goalDepth + 1.0));
      this.addStaticBox(goalWidth / 2 + 1, 1.0, goalDepth / 2 + 1, 0, goalHeight + 1.0, gMidZ);
    });

    // Goal sensors (Rapier sensor colliders inside Blue and Orange goals)
    const createSensor = (zPos: number): number => {
      const body = this.physics.world.createRigidBody(
        RAPIER.RigidBodyDesc.fixed().setTranslation(0, goalHeight / 2, zPos)
      );
      const colDesc = RAPIER.ColliderDesc.cuboid(goalWidth / 2 - 0.5, goalHeight / 2 - 0.4, goalDepth / 2 - 1.2)
        .setSensor(true)
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS)
        .setCollisionGroups(makeCollisionGroups(COLLISION_GROUP.SENSOR, COLLISION_GROUP.BALL));
      const col = this.physics.world.createCollider(colDesc, body);
      return col.handle;
    };

    this.blueGoalSensorHandle = createSensor(-halfL - goalDepth / 2 - 0.8);
    this.orangeGoalSensorHandle = createSensor(halfL + goalDepth / 2 + 0.8);
  }

  public updateVisuals(timeSec: number, isGoalCelebrating: boolean): void {
    if (!this.spectatorMesh || !this.spectatorHeadMesh) return;
    const pulse = isGoalCelebrating ? 1.5 + Math.sin(timeSec * 18) * 0.5 : 0.85 + Math.sin(timeSec * 3.5) * 0.15;
    const temp = new THREE.Color();
    for (let i = 0; i < this.spectatorCount; i++) {
      const base = this.spectatorBaseColors[i];
      const wave = isGoalCelebrating ? 0.6 + 0.4 * Math.sin(timeSec * 16 + i * 0.4) : 1.0;
      temp.copy(base).multiplyScalar(pulse * wave);
      this.spectatorMesh.setColorAt(i, temp);
      temp.copy(this.spectatorHeadBaseColors[i]).multiplyScalar(pulse * wave);
      this.spectatorHeadMesh.setColorAt(i, temp);
    }
    if (this.spectatorMesh.instanceColor) {
      this.spectatorMesh.instanceColor.needsUpdate = true;
    }
    if (this.spectatorHeadMesh.instanceColor) {
      this.spectatorHeadMesh.instanceColor.needsUpdate = true;
    }
  }

  public dispose(): void {
    for (const d of this.disposables) {
      d.dispose();
    }
    this.disposables = [];
  }
}
