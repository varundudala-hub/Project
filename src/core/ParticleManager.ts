import * as THREE from 'three';
import { BoostTrailId } from '../types/game';

interface ParticleSlot {
  active: boolean;
  life: number;
  maxLife: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  scaleStart: number;
  scaleEnd: number;
  gravity: number;
  color: THREE.Color;
  orientation: THREE.Quaternion;
  stretch: number;
}

interface RingSlot {
  active: boolean;
  life: number;
  maxLife: number;
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  scaleStart: number;
  scaleEnd: number;
  color: THREE.Color;
}

const TRAIL_PALETTES: Record<BoostTrailId, [number, number]> = {
  plasma: [0x24f0ff, 0x0066ff],
  solar: [0xffcc33, 0xff4400],
  toxic: [0x7cff3a, 0x00b86b],
  hyper: [0xf45bff, 0x6200ff],
  gold: [0xffe77a, 0xd48800],
};

export class ParticleManager {
  private readonly maxParticles = 900;
  private readonly maxRings = 48;

  private mesh: THREE.InstancedMesh;
  private ringMesh: THREE.InstancedMesh;
  private pool: ParticleSlot[] = [];
  private ringPool: RingSlot[] = [];
  private cursor = 0;
  private ringCursor = 0;

  private readonly dummy = new THREE.Object3D();
  private readonly scratchColor = new THREE.Color();
  private readonly zeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);
  private readonly plasmaAxis = new THREE.Vector3(0, 0, 1);
  private readonly plasmaDirection = new THREE.Vector3();
  private readonly particleSpin = new THREE.Quaternion();
  private readonly particleEuler = new THREE.Euler();

  constructor(scene: THREE.Scene) {
    const geom = new THREE.IcosahedronGeometry(0.42, 0);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.mesh = new THREE.InstancedMesh(geom, mat, this.maxParticles);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;

    for (let i = 0; i < this.maxParticles; i++) {
      this.pool.push({
        active: false,
        life: 0,
        maxLife: 1,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        scaleStart: 1,
        scaleEnd: 0,
        gravity: 0,
        color: new THREE.Color(0xffffff),
        orientation: new THREE.Quaternion(),
        stretch: 1,
      });
      this.mesh.setMatrixAt(i, this.zeroMatrix);
      this.mesh.setColorAt(i, this.scratchColor);
    }
    scene.add(this.mesh);

    const ringGeom = new THREE.RingGeometry(0.72, 1.0, 28);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.75,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.ringMesh = new THREE.InstancedMesh(ringGeom, ringMat, this.maxRings);
    this.ringMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.ringMesh.frustumCulled = false;

    for (let i = 0; i < this.maxRings; i++) {
      this.ringPool.push({
        active: false,
        life: 0,
        maxLife: 1,
        pos: new THREE.Vector3(),
        quat: new THREE.Quaternion(),
        scaleStart: 1,
        scaleEnd: 5,
        color: new THREE.Color(0xffffff),
      });
      this.ringMesh.setMatrixAt(i, this.zeroMatrix);
      this.ringMesh.setColorAt(i, this.scratchColor);
    }
    scene.add(this.ringMesh);
  }

  private allocSlot(): ParticleSlot {
    const slot = this.pool[this.cursor];
    this.cursor = (this.cursor + 1) % this.maxParticles;
    slot.orientation.identity();
    slot.stretch = 1;
    return slot;
  }

  private allocRing(): RingSlot {
    const slot = this.ringPool[this.ringCursor];
    this.ringCursor = (this.ringCursor + 1) % this.maxRings;
    return slot;
  }

  public emitBoostExhaust(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    trail: BoostTrailId
  ): void {
    const palette = TRAIL_PALETTES[trail] || TRAIL_PALETTES.plasma;
    for (let i = 0; i < 3; i++) {
      const p = this.allocSlot();
      p.active = true;
      p.life = 0;
      p.maxLife = 0.26 + Math.random() * 0.18;
      p.pos.set(
        x + (Math.random() - 0.5) * 0.32,
        y + (Math.random() - 0.5) * 0.22,
        z + (Math.random() - 0.5) * 0.32
      );
      p.vel.set(
        vx + (Math.random() - 0.5) * 5.0,
        vy + (Math.random() - 0.5) * 3.2 + 1.1,
        vz + (Math.random() - 0.5) * 5.0
      );
      p.scaleStart = i === 0 ? 0.85 : 0.52 + Math.random() * 0.35;
      p.scaleEnd = 0.04;
      p.gravity = -1.8;
      p.color.setHex(i === 0 ? 0xffffff : i === 1 ? palette[0] : palette[1]);
      p.stretch = i === 0 ? 4.2 : 3.1;
      this.plasmaDirection.copy(p.vel).normalize();
      p.orientation.setFromUnitVectors(this.plasmaAxis, this.plasmaDirection);
    }
  }

  public emitDriftSparks(x: number, y: number, z: number, vx: number, vz: number): void {
    const p = this.allocSlot();
    p.active = true;
    p.life = 0;
    p.maxLife = 0.18 + Math.random() * 0.12;
    p.pos.set(x, y, z);
    p.vel.set(vx + (Math.random() - 0.5) * 6, 2 + Math.random() * 4, vz + (Math.random() - 0.5) * 6);
    p.scaleStart = 0.32;
    p.scaleEnd = 0.02;
    p.gravity = 16;
    p.color.setHex(Math.random() > 0.35 ? 0xffbb33 : 0xffffff);
  }

  public emitBallImpact(x: number, y: number, z: number, intensity: number, teamHex: number): void {
    const count = Math.min(28, Math.max(8, Math.floor(intensity * 26)));
    for (let i = 0; i < count; i++) {
      const p = this.allocSlot();
      p.active = true;
      p.life = 0;
      p.maxLife = 0.25 + Math.random() * 0.25;
      p.pos.set(x, y, z);
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const spd = (6 + Math.random() * 14) * Math.max(0.5, intensity);
      p.vel.set(
        Math.sin(phi) * Math.cos(theta) * spd,
        Math.cos(phi) * spd,
        Math.sin(phi) * Math.sin(theta) * spd
      );
      p.scaleStart = 0.45 + intensity * 0.3;
      p.scaleEnd = 0.02;
      p.gravity = 10;
      p.color.setHex(i % 3 === 0 ? 0xffffff : teamHex);
    }

    const r = this.allocRing();
    r.active = true;
    r.life = 0;
    r.maxLife = 0.32;
    r.pos.set(x, y, z);
    r.quat.setFromEuler(
      new THREE.Euler(Math.random() * Math.PI, Math.random() * Math.PI, 0)
    );
    r.scaleStart = 1.2;
    r.scaleEnd = 5.5 + intensity * 4.5;
    r.color.setHex(teamHex);
  }

  public emitBoostPickup(x: number, y: number, z: number, isLarge: boolean): void {
    const count = isLarge ? 22 : 10;
    for (let i = 0; i < count; i++) {
      const p = this.allocSlot();
      p.active = true;
      p.life = 0;
      p.maxLife = 0.35 + Math.random() * 0.2;
      p.pos.set(x, y + 0.4, z);
      const a = (i / count) * Math.PI * 2;
      const spd = isLarge ? 10 : 6;
      p.vel.set(Math.cos(a) * spd, 4 + Math.random() * 5, Math.sin(a) * spd);
      p.scaleStart = isLarge ? 0.55 : 0.35;
      p.scaleEnd = 0.02;
      p.gravity = 8;
      p.color.setHex(isLarge ? 0xffd13b : 0x24f0ff);
    }
  }

  public emitGoalExplosion(x: number, y: number, z: number, teamColorHex: number): void {
    for (let i = 0; i < 160; i++) {
      const p = this.allocSlot();
      p.active = true;
      p.life = 0;
      p.maxLife = 0.8 + Math.random() * 0.9;
      p.pos.set(x, y, z);
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const spd = 14 + Math.random() * 34;
      p.vel.set(
        Math.sin(phi) * Math.cos(theta) * spd,
        Math.abs(Math.cos(phi)) * spd * 0.8 + 4,
        Math.sin(phi) * Math.sin(theta) * spd
      );
      p.scaleStart = 0.9 + Math.random() * 0.8;
      p.scaleEnd = 0.05;
      p.gravity = 12;
      p.color.setHex(i % 4 === 0 ? 0xffffff : i % 5 === 0 ? 0xffd13b : teamColorHex);
    }

    for (let k = 0; k < 4; k++) {
      const r = this.allocRing();
      r.active = true;
      r.life = 0;
      r.maxLife = 0.65 + k * 0.12;
      r.pos.set(x, y, z);
      r.quat.setFromEuler(new THREE.Euler(k * 0.6, k * 0.9, 0));
      r.scaleStart = 2.0;
      r.scaleEnd = 24 + k * 5;
      r.color.setHex(k % 2 === 0 ? teamColorHex : 0xffffff);
    }
  }

  public emitSupersonicTrail(x: number, y: number, z: number): void {
    const p = this.allocSlot();
    p.active = true;
    p.life = 0;
    p.maxLife = 0.22;
    p.pos.set(x + (Math.random() - 0.5) * 2.4, y + Math.random() * 0.8, z + (Math.random() - 0.5) * 2.4);
    p.vel.set(0, 0.5, 0);
    p.scaleStart = 0.28;
    p.scaleEnd = 0.01;
    p.gravity = 0;
    p.color.setHex(0xb8f6ff);
  }

  public update(dt: number): void {
    let dirtyParticles = false;
    for (let i = 0; i < this.maxParticles; i++) {
      const p = this.pool[i];
      if (!p.active) continue;
      dirtyParticles = true;
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        this.mesh.setMatrixAt(i, this.zeroMatrix);
        continue;
      }

      const t = p.life / p.maxLife;
      p.vel.y -= p.gravity * dt;
      p.pos.addScaledVector(p.vel, dt);

      const s = THREE.MathUtils.lerp(p.scaleStart, p.scaleEnd, t);
      this.dummy.position.copy(p.pos);
      if (p.stretch > 1) {
        this.particleEuler.set(p.life * 4, p.life * 3, 0);
        this.particleSpin.setFromEuler(this.particleEuler);
        this.dummy.quaternion.copy(p.orientation).multiply(this.particleSpin);
        this.dummy.scale.set(s, s, s * p.stretch);
      } else {
        this.dummy.scale.setScalar(s);
        this.dummy.rotation.set(p.life * 4, p.life * 3, 0);
      }
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);

      // Fade brightness smoothly toward end of life
      this.scratchColor.copy(p.color).multiplyScalar(1 - t * 0.75);
      this.mesh.setColorAt(i, this.scratchColor);
    }

    if (dirtyParticles) {
      this.mesh.instanceMatrix.needsUpdate = true;
      if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    }

    let dirtyRings = false;
    for (let i = 0; i < this.maxRings; i++) {
      const r = this.ringPool[i];
      if (!r.active) continue;
      dirtyRings = true;
      r.life += dt;
      if (r.life >= r.maxLife) {
        r.active = false;
        this.ringMesh.setMatrixAt(i, this.zeroMatrix);
        continue;
      }
      const t = r.life / r.maxLife;
      const s = THREE.MathUtils.lerp(r.scaleStart, r.scaleEnd, 1 - (1 - t) * (1 - t));
      this.dummy.position.copy(r.pos);
      this.dummy.quaternion.copy(r.quat);
      this.dummy.scale.setScalar(s);
      this.dummy.updateMatrix();
      this.ringMesh.setMatrixAt(i, this.dummy.matrix);

      this.scratchColor.copy(r.color).multiplyScalar(1 - t);
      this.ringMesh.setColorAt(i, this.scratchColor);
    }

    if (dirtyRings) {
      this.ringMesh.instanceMatrix.needsUpdate = true;
      if (this.ringMesh.instanceColor) this.ringMesh.instanceColor.needsUpdate = true;
    }
  }

  public dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.ringMesh.geometry.dispose();
    (this.ringMesh.material as THREE.Material).dispose();
  }
}
