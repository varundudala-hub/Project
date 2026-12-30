import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { ArenaDimensions, Team } from '../types/game';
import { COLLISION_GROUP, makeCollisionGroups, PhysicsManager } from '../core/PhysicsManager';

import { createSurface, Surface, SurfaceKind } from '../graphics/surfaces';
import { buildAtmosphere, buildStadiumGreebles, buildTerrain } from '../graphics/scenery';

export const ARENA_DIMS: ArenaDimensions = {
  length: 128,
  width: 88,
  height: 34,
  cornerRadius: 10,
  goalWidth: 22,
  goalHeight: 9.0,
  goalDepth: 9.5,
};

export class Arena {
  public readonly dims = ARENA_DIMS;
  public readonly group = new THREE.Group();
  public blueGoalSensorHandle = -1;
  public orangeGoalSensorHandle = -1;

  private readonly crowdUniforms = { uTime: { value: 0 }, uCheer: { value: 0 } };
  private dustMaterial!: THREE.ShaderMaterial;
  private readonly lowDetail = window.matchMedia('(pointer: coarse)').matches;
  private blueGoalLight!: THREE.PointLight;
  private orangeGoalLight!: THREE.PointLight;
  private ledBannerMatBlue!: THREE.MeshBasicMaterial;
  private ledBannerMatOrange!: THREE.MeshBasicMaterial;
  private goalFrameBlueMat!: THREE.MeshStandardMaterial;
  private goalFrameOrangeMat!: THREE.MeshStandardMaterial;
  private jumbotronRing!: THREE.Mesh;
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

  private surface(kind: SurfaceKind, repeatX = 1, repeatY = 1): Surface {
    const surface = createSurface(kind, repeatX, repeatY);
    this.track(surface.normalMap);
    this.track(surface.roughnessMap);
    return surface;
  }

  private createPitchTextures(): {
    map: THREE.CanvasTexture;
    roughnessMap: THREE.CanvasTexture;
    displacementMap: THREE.CanvasTexture;
  } {
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 1536;
    const ctx = canvas.getContext('2d')!;

    const bgGrad = ctx.createLinearGradient(0, 0, 0, canvas.height);
    bgGrad.addColorStop(0, '#091b33');
    bgGrad.addColorStop(0.5, '#0c2338');
    bgGrad.addColorStop(1, '#261410');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const stripes = 14;
    const stripeH = canvas.height / stripes;
    for (let i = 0; i < stripes; i++) {
      ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.055)' : 'rgba(0,0,0,0.08)';
      ctx.fillRect(0, i * stripeH, canvas.width, stripeH);
    }

    ctx.strokeStyle = 'rgba(68, 210, 255, 0.14)';
    ctx.lineWidth = 2;
    const step = 40;
    for (let y = 0; y <= canvas.height; y += step) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(canvas.width, y);
      ctx.stroke();
    }
    for (let x = 0; x <= canvas.width; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, canvas.height);
      ctx.stroke();
    }

    const padX = 36;
    const padY = 26;
    const fw = canvas.width - padX * 2;
    const fh = canvas.height - padY * 2;

    ctx.strokeStyle = 'rgba(235, 248, 255, 0.78)';
    ctx.lineWidth = 6;
    ctx.strokeRect(padX, padY, fw, fh);

    ctx.beginPath();
    ctx.moveTo(padX, canvas.height / 2);
    ctx.lineTo(canvas.width - padX, canvas.height / 2);
    ctx.stroke();

    const cx = canvas.width / 2;
    const cy = canvas.height / 2;
    ctx.beginPath();
    ctx.arc(cx, cy, 134, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(36, 240, 255, 0.055)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(36, 240, 255, 0.75)';
    ctx.lineWidth = 7;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, 78, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(cx, cy - 36);
    ctx.lineTo(cx + 30, cy);
    ctx.lineTo(cx, cy + 36);
    ctx.lineTo(cx - 30, cy);
    ctx.closePath();
    ctx.fillStyle = 'rgba(36, 240, 255, 0.35)';
    ctx.fill();
    ctx.strokeStyle = '#24f0ff';
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.strokeStyle = 'rgba(38, 155, 255, 0.88)';
    ctx.lineWidth = 6;
    ctx.strokeRect(cx - 210, padY, 420, 196);
    ctx.beginPath();
    ctx.arc(cx, padY + 196, 95, 0, Math.PI);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255, 118, 36, 0.88)';
    ctx.strokeRect(cx - 210, canvas.height - padY - 196, 420, 196);
    ctx.beginPath();
    ctx.arc(cx, canvas.height - padY - 196, 95, Math.PI, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = 'rgba(27, 140, 255, 0.36)';
    ctx.fillRect(0, 0, canvas.width, padY);
    ctx.fillStyle = 'rgba(255, 107, 26, 0.36)';
    ctx.fillRect(0, canvas.height - padY, canvas.width, padY);

    const map = new THREE.CanvasTexture(canvas);
    map.anisotropy = 8;
    map.colorSpace = THREE.SRGBColorSpace;

    const rCanvas = document.createElement('canvas');
    rCanvas.width = 512;
    rCanvas.height = 768;
    const rCtx = rCanvas.getContext('2d')!;
    rCtx.fillStyle = '#9a9a9a';
    rCtx.fillRect(0, 0, 512, 768);
    rCtx.strokeStyle = '#383838';
    rCtx.lineWidth = 4;
    rCtx.strokeRect(18, 13, 476, 742);
    rCtx.beginPath();
    rCtx.arc(256, 384, 67, 0, Math.PI * 2);
    rCtx.stroke();

    const roughnessMap = new THREE.CanvasTexture(rCanvas);
    roughnessMap.anisotropy = 4;

    const heightCanvas = document.createElement('canvas');
    heightCanvas.width = 256;
    heightCanvas.height = 384;
    const heightCtx = heightCanvas.getContext('2d')!;
    const heightImage = heightCtx.createImageData(heightCanvas.width, heightCanvas.height);
    for (let y = 0; y < heightCanvas.height; y++) {
      for (let x = 0; x < heightCanvas.width; x++) {
        const u = (x / heightCanvas.width) * Math.PI * 2;
        const v = (y / heightCanvas.height) * Math.PI * 2;
        const relief =
          Math.sin(u * 7) * Math.cos(v * 9) * 0.48 +
          Math.sin(u * 13 + v * 5) * 0.24 +
          Math.cos(u * 3 - v * 17) * 0.16;
        const value = Math.round(128 + relief * 76);
        const index = (y * heightCanvas.width + x) * 4;
        heightImage.data[index] = value;
        heightImage.data[index + 1] = value;
        heightImage.data[index + 2] = value;
        heightImage.data[index + 3] = 255;
      }
    }
    heightCtx.putImageData(heightImage, 0, 0);

    const displacementMap = new THREE.CanvasTexture(heightCanvas);
    displacementMap.wrapS = THREE.RepeatWrapping;
    displacementMap.wrapT = THREE.RepeatWrapping;
    displacementMap.repeat.set(3, 4);
    displacementMap.anisotropy = 4;

    return {
      map: this.track(map),
      roughnessMap: this.track(roughnessMap),
      displacementMap: this.track(displacementMap),
    };
  }

  private createWallHexTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, 256, 256);

    ctx.strokeStyle = 'rgba(92, 224, 255, 0.34)';
    ctx.lineWidth = 2.0;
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

  /**
   * Builds a clean 45-degree bevel apron along any straight wall segment whose
   * inward floor-normal is (nx, nz), starting at wall midpoint (wx, wz).
   * Top surface runs seamlessly from (inward=3m, y=0) up to (inward=0m, y=3m).
   */
  private getPerimeterSegments(): Array<{
    wx: number;
    wz: number;
    nx: number;
    nz: number;
    span: number;
    teamSide: Team | 'split';
  }> {
    const { length, width, cornerRadius, goalWidth } = this.dims;
    const halfL = length / 2; // 64
    const halfW = width / 2;  // 44
    const sideSpan = length - cornerRadius * 2; // 108
    const cornerDiag = Math.hypot(cornerRadius, cornerRadius); // 14.142
    const wingSpan = halfW - cornerRadius - goalWidth / 2; // 44 - 10 - 11 = 23
    const wingMidX = goalWidth / 2 + wingSpan / 2; // 11 + 11.5 = 22.5

    return [
      // Left & Right sidewalls
      { wx: -halfW, wz: 0, nx: 1, nz: 0, span: sideSpan, teamSide: 'split' },
      { wx: halfW, wz: 0, nx: -1, nz: 0, span: sideSpan, teamSide: 'split' },
      // 4 Diagonal corner walls
      {
        wx: -halfW + cornerRadius / 2,
        wz: -halfL + cornerRadius / 2,
        nx: Math.SQRT1_2,
        nz: Math.SQRT1_2,
        span: cornerDiag,
        teamSide: 'blue',
      },
      {
        wx: halfW - cornerRadius / 2,
        wz: -halfL + cornerRadius / 2,
        nx: -Math.SQRT1_2,
        nz: Math.SQRT1_2,
        span: cornerDiag,
        teamSide: 'blue',
      },
      {
        wx: -halfW + cornerRadius / 2,
        wz: halfL - cornerRadius / 2,
        nx: Math.SQRT1_2,
        nz: -Math.SQRT1_2,
        span: cornerDiag,
        teamSide: 'orange',
      },
      {
        wx: halfW - cornerRadius / 2,
        wz: halfL - cornerRadius / 2,
        nx: -Math.SQRT1_2,
        nz: -Math.SQRT1_2,
        span: cornerDiag,
        teamSide: 'orange',
      },
      // 4 End-wall wings beside the Blue and Orange goals
      { wx: -wingMidX, wz: -halfL, nx: 0, nz: 1, span: wingSpan, teamSide: 'blue' },
      { wx: wingMidX, wz: -halfL, nx: 0, nz: 1, span: wingSpan, teamSide: 'blue' },
      { wx: -wingMidX, wz: halfL, nx: 0, nz: -1, span: wingSpan, teamSide: 'orange' },
      { wx: wingMidX, wz: halfL, nx: 0, nz: -1, span: wingSpan, teamSide: 'orange' },
    ];
  }

  private orientFromInwardNormal(
    nx: number,
    nz: number,
    tiltUpRad = 0
  ): THREE.Quaternion {
    // Basis: local +X = inward normal (nx, 0, nz), local +Y = (0, 1, 0), local +Z = X cross Y = (-nz, 0, nx)
    const basis = new THREE.Matrix4().makeBasis(
      new THREE.Vector3(nx, 0, nz),
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(-nz, 0, nx)
    );
    const qBase = new THREE.Quaternion().setFromRotationMatrix(basis);
    if (tiltUpRad !== 0) {
      // Rotate around local +Z so local +Y tilts toward local +X (inward) and local +X tilts downward
      const qTilt = new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(0, 0, 1),
        -tiltUpRad
      );
      qBase.multiply(qTilt);
    }
    return qBase;
  }

  private buildVisuals(): void {
    const { length, width, height, cornerRadius, goalWidth, goalHeight, goalDepth } = this.dims;
    const halfL = length / 2;
    const halfW = width / 2;

    // 1. Atmospheric Night-Arena Skybox Shader
    const skyGeo = this.track(new THREE.SphereGeometry(340, 36, 24));
    const skyMat = this.track(
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        uniforms: {
          topColor: { value: new THREE.Color(0x030714) },
          midColor: { value: new THREE.Color(0x0b1f44) },
          horizonColor: { value: new THREE.Color(0x2d6394) },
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
          float hash(vec3 p) {
            p = fract(p * 0.3183099 + 0.1);
            p *= 17.0;
            return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
          }
          void main() {
            vec3 dir = normalize(vWorldPos);
            float h = clamp(dir.y, 0.0, 1.0);
            vec3 col = mix(horizonColor, midColor, smoothstep(0.0, 0.32, h));
            col = mix(col, topColor, smoothstep(0.32, 0.88, h));
            float star = step(0.9965, hash(floor(dir * 260.0)));
            col += vec3(0.7, 0.88, 1.0) * star * smoothstep(0.15, 0.65, h);
            float cloud = sin(dir.x * 5.0 + sin(dir.z * 7.0)) * sin(dir.y * 9.0 + sin(dir.x * 11.0))
              * sin(dir.z * 6.0 + dir.y * 4.0);
            col += mix(vec3(0.16, 0.04, 0.3), vec3(0.02, 0.2, 0.3), step(0.0, dir.x))
              * smoothstep(0.02, 0.75, cloud) * smoothstep(0.04, 0.3, h);
            col += vec3(0.1, 0.22, 0.34) * pow(1.0 - h, 9.0);
            gl_FragColor = vec4(col, 1.0);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }
        `,
      })
    );
    this.group.add(new THREE.Mesh(skyGeo, skyMat));

    const outerFloorGeo = this.track(new THREE.CircleGeometry(300, 48));
    const outerFloorMat = this.track(
      new THREE.MeshStandardMaterial({ color: 0x050a14, roughness: 0.92, metalness: 0.15 })
    );
    const outerFloor = new THREE.Mesh(outerFloorGeo, outerFloorMat);
    outerFloor.rotation.x = -Math.PI / 2;
    outerFloor.position.y = -0.35;
    this.group.add(outerFloor);

    this.buildDistantSkyline();
    buildTerrain(this.group, (item) => this.track(item));
    this.dustMaterial = buildAtmosphere(
      this.group,
      this.dims,
      (item) => this.track(item),
      this.lowDetail ? 350 : 1400
    );

    // 2. Playing Field Pitch
    const {
      map: pitchTex,
      roughnessMap: pitchRough,
      displacementMap: pitchDisplacement,
    } = this.createPitchTextures();
    const pitchGeo = this.track(new THREE.PlaneGeometry(width, length, 128, 192));
    const pitchMat = this.track(
      new THREE.MeshStandardMaterial({
        map: pitchTex,
        roughnessMap: pitchRough,
        normalMap: this.surface('turf', 11, 16).normalMap,
        normalScale: new THREE.Vector2(0.35, 0.35),
        displacementMap: pitchDisplacement,
        displacementScale: 0.06,
        displacementBias: -0.03,
        roughness: 0.48,
        metalness: 0.2,
      })
    );
    const pitch = new THREE.Mesh(pitchGeo, pitchMat);
    pitch.rotation.x = -Math.PI / 2;
    pitch.receiveShadow = true;
    this.group.add(pitch);

    // 3. Perimeter Glass Walls + Exact Flush 45° Corner/Wall Bevel Ramps (1:1 with physics!)
    const apronMat = this.track(
      new THREE.MeshStandardMaterial({
        color: 0x1c3656,
        roughness: 0.55,
        metalness: 0.82,
        ...this.surface('plating', 2, 12),
      })
    );
    this.ledBannerMatBlue = this.track(new THREE.MeshBasicMaterial({ color: 0x1b8cff }));
    this.ledBannerMatOrange = this.track(new THREE.MeshBasicMaterial({ color: 0xff6b1a }));

    const hexTex = this.createWallHexTexture();
    const wallMat = this.track(
      new THREE.MeshPhysicalMaterial({
        color: 0x1b72b8,
        map: hexTex,
        transparent: true,
        opacity: 0.24,
        roughness: 0.12,
        metalness: 0.25,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );

    const segments = this.getPerimeterSegments();
    const rampHalfLen = 2.3;
    const rampHalfThick = 0.25;
    // Offset so top face of 45-degree slab meets (inward=0, y=3) and (inward=3, y=0) cleanly
    const rampCenterOffset = 1.5 - rampHalfThick * Math.SQRT1_2;

    for (const seg of segments) {
      // Visual transparent wall plane facing inward (+X local -> rotated -90° Y so Plane normal +Z aligns with +X)
      const wallGeo = this.track(new THREE.PlaneGeometry(seg.span, height));
      const wallMesh = new THREE.Mesh(wallGeo, wallMat);
      wallMesh.position.set(seg.wx, height / 2, seg.wz);
      const qWall = this.orientFromInwardNormal(seg.nx, seg.nz, 0);
      const qPlaneAlign = new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(0, 1, 0),
        Math.PI / 2
      );
      wallMesh.quaternion.copy(qWall).multiply(qPlaneAlign);
      this.group.add(wallMesh);

      // Visual 45-degree perimeter ramp apron (exact match to physics collider)
      const rampGeo = this.track(
        new THREE.BoxGeometry(rampHalfLen * 2, rampHalfThick * 2, seg.span)
      );
      const rampMesh = new THREE.Mesh(rampGeo, apronMat);
      rampMesh.position.set(
        seg.wx + seg.nx * rampCenterOffset,
        rampCenterOffset,
        seg.wz + seg.nz * rampCenterOffset
      );
      rampMesh.quaternion.copy(this.orientFromInwardNormal(seg.nx, seg.nz, Math.PI / 4));
      this.group.add(rampMesh);

      // Glowing curb LED rail at top of ramp (y = 3.0)
      if (seg.teamSide === 'split') {
        const halfCurbGeo = this.track(new THREE.BoxGeometry(0.24, 0.24, seg.span / 2));
        const blueCurb = new THREE.Mesh(halfCurbGeo, this.ledBannerMatBlue);
        blueCurb.position.set(seg.wx + seg.nx * 0.14, 3.05, -seg.span / 4);
        blueCurb.quaternion.copy(qWall);
        this.group.add(blueCurb);

        const orangeCurb = new THREE.Mesh(halfCurbGeo, this.ledBannerMatOrange);
        orangeCurb.position.set(seg.wx + seg.nx * 0.14, 3.05, seg.span / 4);
        orangeCurb.quaternion.copy(qWall);
        this.group.add(orangeCurb);
      } else {
        const curbGeo = this.track(new THREE.BoxGeometry(0.24, 0.24, seg.span));
        const curbMat = seg.teamSide === 'blue' ? this.ledBannerMatBlue : this.ledBannerMatOrange;
        const curb = new THREE.Mesh(curbGeo, curbMat);
        curb.position.set(seg.wx + seg.nx * 0.14, 3.05, seg.wz + seg.nz * 0.14);
        curb.quaternion.copy(qWall);
        this.group.add(curb);
      }
    }

    // Wall headers above Blue and Orange goals
    const topHeaderGeo = this.track(new THREE.PlaneGeometry(goalWidth, height - goalHeight));
    [-1, 1].forEach((sign) => {
      const header = new THREE.Mesh(topHeaderGeo, wallMat);
      header.position.set(0, goalHeight + (height - goalHeight) / 2, sign * halfL);
      header.rotation.y = sign === -1 ? 0 : Math.PI;
      this.group.add(header);
    });

    // Overhead Dome Frame Trusses & Midfield Holographic Jumbotron
    const trussMat = this.track(
      new THREE.MeshStandardMaterial({
        color: 0x162238,
        metalness: 0.82,
        roughness: 0.25,
      })
    );
    const neonRibMat = this.track(new THREE.MeshBasicMaterial({ color: 0x24f0ff }));

    const archCount = 7;
    for (let i = 0; i < archCount; i++) {
      const z = -halfL + cornerRadius + (i / (archCount - 1)) * (length - cornerRadius * 2);
      const archGeo = this.track(new THREE.TorusGeometry(halfW, 0.55, 8, 36, Math.PI));
      const arch = new THREE.Mesh(archGeo, trussMat);
      arch.position.set(0, height - 10, z);
      arch.scale.set(1, 0.34, 1);
      this.group.add(arch);

      if (i % 2 === 0) {
        const ribGeo = this.track(new THREE.TorusGeometry(halfW - 0.55, 0.18, 6, 36, Math.PI));
        const rib = new THREE.Mesh(ribGeo, neonRibMat);
        rib.position.set(0, height - 10, z);
        rib.scale.set(1, 0.34, 1);
        this.group.add(rib);
      }
    }

    const jumboRingGeo = this.track(new THREE.TorusGeometry(10.5, 0.45, 10, 48));
    jumboRingGeo.rotateX(Math.PI / 2);
    this.jumbotronRing = new THREE.Mesh(jumboRingGeo, neonRibMat);
    this.jumbotronRing.position.set(0, height - 1.2, 0);
    this.group.add(this.jumbotronRing);

    const jumboCoreGeo = this.track(new THREE.CylinderGeometry(8.5, 7.2, 2.8, 8));
    const jumboCoreMat = this.track(
      new THREE.MeshStandardMaterial({
        color: 0x0f1a2d,
        metalness: 0.8,
        roughness: 0.25,
        emissive: 0x0c3468,
        emissiveIntensity: 0.7,
      })
    );
    const jumboCore = new THREE.Mesh(jumboCoreGeo, jumboCoreMat);
    jumboCore.position.set(0, height + 0.5, 0);
    this.group.add(jumboCore);

    // Top rim border
    const rimBarGeo = this.track(new THREE.BoxGeometry(0.48, 0.48, (length - cornerRadius * 2) / 2));
    [-1, 1].forEach((side) => {
      const blueRim = new THREE.Mesh(rimBarGeo, this.ledBannerMatBlue);
      blueRim.position.set(side * halfW, height, -(length - cornerRadius * 2) / 4);
      this.group.add(blueRim);

      const orangeRim = new THREE.Mesh(rimBarGeo, this.ledBannerMatOrange);
      orangeRim.position.set(side * halfW, height, (length - cornerRadius * 2) / 4);
      this.group.add(orangeRim);
    });

    // 4. Goals (Blue at -Z, Orange at +Z)
    this.goalFrameBlueMat = this.track(
      new THREE.MeshStandardMaterial({
        color: 0x249bff,
        emissive: 0x1064d6,
        emissiveIntensity: 1.5,
        metalness: 0.7,
        roughness: 0.2,
      })
    );
    this.goalFrameOrangeMat = this.track(
      new THREE.MeshStandardMaterial({
        color: 0xff7724,
        emissive: 0xc94208,
        emissiveIntensity: 1.5,
        metalness: 0.7,
        roughness: 0.2,
      })
    );

    this.buildGoalVisuals('blue', -halfL, -1, goalWidth, goalHeight, goalDepth);
    this.buildGoalVisuals('orange', halfL, 1, goalWidth, goalHeight, goalDepth);

    // 5. Stadium Seating & Lighting
    this.buildStadiumSeating();
    this.buildGreebles();
    buildStadiumGreebles(
      this.group,
      this.dims,
      this.surface('plating'),
      (item) => this.track(item),
      this.lowDetail ? 0.45 : 1
    );
    this.buildLighting();
  }

  private buildDistantSkyline(): void {
    const bldgMat = this.track(
      new THREE.MeshStandardMaterial({
        color: 0x091326,
        roughness: 0.7,
        metalness: 0.4,
      })
    );
    const count = 36;
    const bldgGeo = this.track(new THREE.BoxGeometry(1, 1, 1));
    const bldgMesh = new THREE.InstancedMesh(bldgGeo, bldgMat, count);
    const stripGeo = this.track(new THREE.BoxGeometry(1, 1, 1));
    const stripMat = this.track(new THREE.MeshBasicMaterial({ color: 0xffffff }));
    const stripMesh = new THREE.InstancedMesh(stripGeo, stripMat, count);
    const dummy = new THREE.Object3D();
    const stripColor = new THREE.Color();

    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      const dist = 165 + (i % 4) * 22;
      const w = 10 + (i % 3) * 5;
      const h = 24 + ((i * 7) % 45);
      dummy.position.set(Math.cos(a) * dist, h / 2 - 2, Math.sin(a) * dist);
      dummy.scale.set(w, h, w);
      dummy.lookAt(0, h / 2 - 2, 0);
      dummy.updateMatrix();
      bldgMesh.setMatrixAt(i, dummy.matrix);

      dummy.position.set(
        Math.cos(a) * (dist - w * 0.52),
        h - 4,
        Math.sin(a) * (dist - w * 0.52)
      );
      dummy.scale.set(w * 0.6, 0.7, 0.5);
      dummy.lookAt(0, h - 4, 0);
      dummy.updateMatrix();
      stripMesh.setMatrixAt(i, dummy.matrix);
      stripColor.setHex(i % 2 === 0 ? 0x1b8cff : 0x24f0ff);
      stripMesh.setColorAt(i, stripColor);
    }
    bldgMesh.instanceMatrix.needsUpdate = true;
    stripMesh.instanceMatrix.needsUpdate = true;
    if (stripMesh.instanceColor) stripMesh.instanceColor.needsUpdate = true;
    bldgMesh.computeBoundingSphere();
    stripMesh.computeBoundingSphere();
    this.group.add(bldgMesh, stripMesh);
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

    const postGeo = this.track(new THREE.CylinderGeometry(0.45, 0.45, gh, 16));
    const leftPost = new THREE.Mesh(postGeo, frameMat);
    leftPost.position.set(-gw / 2, gh / 2, zLine);
    this.group.add(leftPost);

    const rightPost = new THREE.Mesh(postGeo, frameMat);
    rightPost.position.set(gw / 2, gh / 2, zLine);
    this.group.add(rightPost);

    const crossbarGeo = this.track(new THREE.CylinderGeometry(0.45, 0.45, gw + 0.9, 16));
    const crossbar = new THREE.Mesh(crossbarGeo, frameMat);
    crossbar.rotation.z = Math.PI / 2;
    crossbar.position.set(0, gh, zLine);
    this.group.add(crossbar);

    const netMat = this.track(
      new THREE.MeshBasicMaterial({
        color: netColor,
        wireframe: true,
        transparent: true,
        opacity: 0.4,
      })
    );
    const backNetGeo = this.track(new THREE.PlaneGeometry(gw, gh, 16, 7));
    const backNet = new THREE.Mesh(backNetGeo, netMat);
    backNet.position.set(0, gh / 2, zLine + dir * gd);
    this.group.add(backNet);

    const sideNetGeo = this.track(new THREE.PlaneGeometry(gd, gh, 7, 7));
    [-1, 1].forEach((sx) => {
      const sNet = new THREE.Mesh(sideNetGeo, netMat);
      sNet.position.set((sx * gw) / 2, gh / 2, zLine + dir * (gd / 2));
      sNet.rotation.y = Math.PI / 2;
      this.group.add(sNet);
    });

    const topNetGeo = this.track(new THREE.PlaneGeometry(gw, gd, 16, 7));
    const topNet = new THREE.Mesh(topNetGeo, netMat);
    topNet.position.set(0, gh, zLine + dir * (gd / 2));
    topNet.rotation.x = Math.PI / 2;
    this.group.add(topNet);

    const floorMat = this.track(
      new THREE.MeshStandardMaterial({
        color: 0x0b1524,
        emissive: netColor,
        emissiveIntensity: 0.55,
        roughness: 0.35,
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
      new THREE.MeshStandardMaterial({
        color: 0x17233c,
        roughness: 0.9,
        metalness: 0.55,
        ...this.surface('plating', 3, 14),
      })
    );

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

    this.buildCrowd();

    const towerGeo = this.track(new THREE.BoxGeometry(3.2, 46, 3.2));
    const towerMat = this.track(
      new THREE.MeshStandardMaterial({ color: 0x162238, metalness: 0.75, roughness: 0.3 })
    );
    const panelGeo = this.track(new THREE.BoxGeometry(9, 3.8, 1.5));
    const panelMat = this.track(new THREE.MeshBasicMaterial({ color: 0xe6f8ff }));
    const beamGeo = this.track(new THREE.ConeGeometry(20, 68, 18, 1, true));
    beamGeo.translate(0, -34, 0);
    beamGeo.rotateX(Math.PI / 2);
    const beamMat = this.track(
      new THREE.MeshBasicMaterial({
        color: 0x82dfff,
        transparent: true,
        opacity: 0.065,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );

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

      const beam = new THREE.Mesh(beamGeo, beamMat);
      beam.position.set(tx, 45, tz);
      beam.lookAt(tx * 0.25, 0, tz * 0.35);
      this.group.add(beam);
    }
  }

  /** Spectators are a single instanced draw call, animated entirely on the GPU. */
  private buildCrowd(): void {
    const halfL = this.dims.length / 2;
    const halfW = this.dims.width / 2;
    const spacing = this.lowDetail ? 3.2 : 1.35;
    const seats: Array<[number, number, number]> = [];
    for (let tier = 0; tier < 3; tier++) {
      for (const side of [-1, 1]) {
        for (let z = -halfL + 2; z <= halfL - 2; z += spacing) {
          seats.push([side * (halfW + 6.5 + tier * 6.5), 5.3 + tier * 3.8, z]);
        }
        for (let x = -halfW + 2; x <= halfW - 2; x += spacing) {
          seats.push([x, 8.3 + tier * 3.8, side * (halfL + 14 + tier * 6.5)]);
        }
      }
    }

    const geometry = this.track(new THREE.CapsuleGeometry(0.34, 0.62, 3, 8));
    const material = this.track(new THREE.MeshBasicMaterial({ color: 0xffffff }));
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.crowdUniforms);
      shader.vertexShader = `uniform float uTime;\nuniform float uCheer;\n${shader.vertexShader}`.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float phase = instanceMatrix[3].x * 1.7 + instanceMatrix[3].z * 2.3;
        float jump = max(0.0, sin(uTime * mix(2.4, 14.0, uCheer) + phase));
        transformed.y += jump * mix(0.12, 0.75, uCheer);`
      );
    };

    const crowd = new THREE.InstancedMesh(geometry, material, seats.length);
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    seats.forEach(([x, y, z], i) => {
      dummy.position.set(x, y + Math.random() * 0.2, z);
      dummy.updateMatrix();
      crowd.setMatrixAt(i, dummy.matrix);
      color.setHex(Math.random() > 0.2 ? (z < 0 ? 0x2496ff : 0xff7724) : 0xffffff);
      crowd.setColorAt(i, color.multiplyScalar(0.35 + Math.random() * 0.75));
    });
    crowd.computeBoundingSphere();
    this.group.add(crowd);
  }

  private buildGreebles(): void {
    const { length, width } = this.dims;
    const halfL = length / 2;
    const halfW = width / 2;
    const maxPanels = 24;
    const panelMesh = new THREE.InstancedMesh(
      this.track(new THREE.BoxGeometry(7, 1.7, 0.35)),
      this.track(
        new THREE.MeshPhysicalMaterial({
          color: 0x263b55,
          metalness: 0.88,
          roughness: 0.22,
          clearcoat: 0.65,
        })
      ),
      maxPanels
    );
    const stripMesh = new THREE.InstancedMesh(
      this.track(new THREE.BoxGeometry(5.4, 0.34, 0.12)),
      this.track(new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false })),
      maxPanels
    );
    const ventMesh = new THREE.InstancedMesh(
      this.track(new THREE.BoxGeometry(0.48, 0.1, 0.06)),
      this.track(
        new THREE.MeshStandardMaterial({
          color: 0x07111e,
          metalness: 0.6,
          roughness: 0.52,
        })
      ),
      maxPanels * 3
    );
    const dummy = new THREE.Object3D();
    const panelColor = new THREE.Color();
    const teamColor = new THREE.Color();
    const frontOffset = new THREE.Vector3();
    let count = 0;

    const addPanel = (x: number, y: number, z: number, rotationY: number, color: number): void => {
      if (count >= maxPanels) return;
      dummy.position.set(x, y, z);
      dummy.rotation.set(0, rotationY, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      panelMesh.setMatrixAt(count, dummy.matrix);
      panelColor.setHex(0xffffff);
      panelMesh.setColorAt(count, panelColor);

      teamColor.setHex(color);
      frontOffset.set(0, 0.2, 0.23).applyEuler(dummy.rotation);
      dummy.position.add(frontOffset);
      dummy.updateMatrix();
      stripMesh.setMatrixAt(count, dummy.matrix);
      stripMesh.setColorAt(count, teamColor);

      for (let vent = 0; vent < 3; vent++) {
        dummy.position.set(x, y, z);
        dummy.rotation.set(0, rotationY, 0);
        frontOffset.set((vent - 1) * 0.9, -0.48, 0.21).applyEuler(dummy.rotation);
        dummy.position.add(frontOffset);
        dummy.updateMatrix();
        ventMesh.setMatrixAt(count * 3 + vent, dummy.matrix);
      }
      count++;
    };

    for (const side of [-1, 1]) {
      const x = side * (halfW - 0.7);
      for (let z = -halfL + 13; z <= halfL - 13; z += 17) {
        addPanel(
          x,
          6.2,
          z,
          side < 0 ? Math.PI / 2 : -Math.PI / 2,
          z < 0 ? 0x269cff : 0xff8236
        );
      }
    }

    for (const end of [-1, 1]) {
      const z = end * (halfL - 0.7);
      for (let x = -halfW + 12; x <= halfW - 12; x += 16) {
        if (Math.abs(x) < this.dims.goalWidth / 2 + 3.5) continue; // keep the goal mouth clear
        addPanel(x, 6.2, z, end < 0 ? 0 : Math.PI, end < 0 ? 0x269cff : 0xff8236);
      }
    }

    panelMesh.count = count;
    stripMesh.count = count;
    ventMesh.count = count * 3;
    panelMesh.instanceMatrix.needsUpdate = true;
    stripMesh.instanceMatrix.needsUpdate = true;
    ventMesh.instanceMatrix.needsUpdate = true;
    if (panelMesh.instanceColor) panelMesh.instanceColor.needsUpdate = true;
    if (stripMesh.instanceColor) stripMesh.instanceColor.needsUpdate = true;
    panelMesh.computeBoundingSphere();
    stripMesh.computeBoundingSphere();
    ventMesh.computeBoundingSphere();
    this.group.add(panelMesh, stripMesh, ventMesh);
  }

  private buildLighting(): void {
    const hemi = new THREE.HemisphereLight(0x9ed4ff, 0x101828, 1.25);
    this.group.add(hemi);

    const mainDir = new THREE.DirectionalLight(0xffffff, 2.1);
    mainDir.position.set(28, 68, 22);
    mainDir.castShadow = true;
    mainDir.shadow.mapSize.set(2048, 2048);
    mainDir.shadow.camera.near = 10;
    mainDir.shadow.camera.far = 190;
    mainDir.shadow.camera.left = -75;
    mainDir.shadow.camera.right = 75;
    mainDir.shadow.camera.top = 75;
    mainDir.shadow.camera.bottom = -75;
    mainDir.shadow.bias = -0.0005;
    this.group.add(mainDir);

    const rimDir = new THREE.DirectionalLight(0x6eb8ff, 0.75);
    rimDir.position.set(-34, 42, -38);
    this.group.add(rimDir);

    this.blueGoalLight = new THREE.PointLight(0x1b8cff, 95, 60, 1.45);
    this.blueGoalLight.position.set(0, 8, -this.dims.length / 2 + 2);
    this.group.add(this.blueGoalLight);

    this.orangeGoalLight = new THREE.PointLight(0xff6b1a, 95, 60, 1.45);
    this.orangeGoalLight.position.set(0, 8, this.dims.length / 2 - 2);
    this.group.add(this.orangeGoalLight);
  }

  private addStaticBoxQuat(
    hx: number,
    hy: number,
    hz: number,
    x: number,
    y: number,
    z: number,
    quat?: THREE.Quaternion,
    restitution = 0.55,
    friction = 0.35
  ): RAPIER.Collider {
    const bodyDesc = RAPIER.RigidBodyDesc.fixed().setTranslation(x, y, z);
    if (quat) {
      bodyDesc.setRotation({ x: quat.x, y: quat.y, z: quat.z, w: quat.w });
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

    // Main pitch floor (extends cleanly into goals)
    this.addStaticBoxQuat(
      halfW + 10,
      1.0,
      halfL + goalDepth + 4,
      0,
      -1.0,
      0,
      undefined,
      0.55,
      0.65
    );

    // Ceiling
    this.addStaticBoxQuat(halfW + 10, 1.0, halfL + 10, 0, height + 1.0, 0, undefined, 0.6, 0.3);

    // Exact 1:1 Perimeter Walls + 45° Floor-Wall Ramps matching the visual meshes
    const segments = this.getPerimeterSegments();
    const rampHalfLen = 2.3;
    const rampHalfThick = 0.25;
    const rampCenterOffset = 1.5 - rampHalfThick * Math.SQRT1_2;

    for (const seg of segments) {
      const qWall = this.orientFromInwardNormal(seg.nx, seg.nz, 0);
      // Shift wall box outward by wallT along -normal so inner face aligns exactly at (wx, wz)
      this.addStaticBoxQuat(
        wallT,
        height / 2 + 2,
        seg.span / 2 + 0.2,
        seg.wx - seg.nx * wallT,
        height / 2,
        seg.wz - seg.nz * wallT,
        qWall,
        0.65,
        0.2
      );

      // 45-degree perimeter ramp collider (exact match to visual apron mesh)
      const qRamp = this.orientFromInwardNormal(seg.nx, seg.nz, Math.PI / 4);
      this.addStaticBoxQuat(
        rampHalfLen,
        rampHalfThick,
        seg.span / 2,
        seg.wx + seg.nx * rampCenterOffset,
        rampCenterOffset,
        seg.wz + seg.nz * rampCenterOffset,
        qRamp,
        0.45,
        0.55
      );
    }

    // Goal headers & goal box interiors
    const headerHeight = height - goalHeight;
    [-1, 1].forEach((sign) => {
      const zWall = sign * (halfL + wallT);

      this.addStaticBoxQuat(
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

      const gMidZ = sign * (halfL + goalDepth / 2);
      this.addStaticBoxQuat(
        1.0,
        goalHeight / 2 + 0.5,
        goalDepth / 2 + 1,
        -goalWidth / 2 - 1.0,
        goalHeight / 2,
        gMidZ
      );
      this.addStaticBoxQuat(
        1.0,
        goalHeight / 2 + 0.5,
        goalDepth / 2 + 1,
        goalWidth / 2 + 1.0,
        goalHeight / 2,
        gMidZ
      );
      this.addStaticBoxQuat(
        goalWidth / 2 + 1,
        goalHeight / 2 + 0.5,
        1.0,
        0,
        goalHeight / 2,
        sign * (halfL + goalDepth + 1.0)
      );
      this.addStaticBoxQuat(
        goalWidth / 2 + 1,
        1.0,
        goalDepth / 2 + 1,
        0,
        goalHeight + 1.0,
        gMidZ
      );
    });

    // Goal sensors
    const createSensor = (zPos: number): number => {
      const body = this.physics.world.createRigidBody(
        RAPIER.RigidBodyDesc.fixed().setTranslation(0, goalHeight / 2, zPos)
      );
      const colDesc = RAPIER.ColliderDesc.cuboid(
        goalWidth / 2 - 0.5,
        goalHeight / 2 - 0.4,
        goalDepth / 2 - 1.2
      )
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
    this.jumbotronRing.rotation.z = timeSec * 0.28;

    const goalPulse = isGoalCelebrating ? 165 + Math.sin(timeSec * 20) * 60 : 95;
    this.blueGoalLight.intensity = goalPulse;
    this.orangeGoalLight.intensity = goalPulse;

    this.crowdUniforms.uTime.value = timeSec;
    this.crowdUniforms.uCheer.value = isGoalCelebrating ? 1 : 0;
    this.dustMaterial.uniforms.uTime.value = timeSec;
  }

  public dispose(): void {
    for (const d of this.disposables) {
      d.dispose();
    }
    this.disposables = [];
  }
}
