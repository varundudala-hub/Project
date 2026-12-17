import * as THREE from 'three';
import { CarController } from '../entities/CarController';
import { ParticleManager } from '../core/ParticleManager';
import { AudioManager } from '../core/AudioManager';

export interface BoostPad {
  x: number;
  z: number;
  isLarge: boolean;
  amount: number;
  respawnTime: number;
  cooldown: number;
  active: boolean;
  baseMesh: THREE.Mesh;
  orbMesh: THREE.Mesh;
}

export class BoostManager {
  public pads: BoostPad[] = [];
  private group = new THREE.Group();
  private disposables: Array<{ dispose: () => void }> = [];
  private readonly tmpCarPos = new THREE.Vector3();

  constructor(
    private scene: THREE.Scene,
    private particles: ParticleManager,
    private audio: AudioManager
  ) {
    this.createPads();
    scene.add(this.group);
  }

  private track<T extends { dispose: () => void }>(d: T): T {
    this.disposables.push(d);
    return d;
  }

  private createPads(): void {
    const smallBaseGeo = this.track(new THREE.CylinderGeometry(1.15, 1.25, 0.14, 16));
    const largeBaseGeo = this.track(new THREE.CylinderGeometry(1.75, 1.9, 0.18, 20));
    const smallOrbGeo = this.track(new THREE.OctahedronGeometry(0.45, 0));
    const largeOrbGeo = this.track(new THREE.IcosahedronGeometry(0.95, 1));

    const padMat = this.track(
      new THREE.MeshStandardMaterial({ color: 0x162238, metalness: 0.7, roughness: 0.3 })
    );
    const smallOrbMat = this.track(
      new THREE.MeshBasicMaterial({ color: 0x24f0ff })
    );
    const largeOrbMat = this.track(
      new THREE.MeshBasicMaterial({ color: 0xffd13b })
    );

    const addPad = (x: number, z: number, isLarge: boolean): void => {
      const base = new THREE.Mesh(isLarge ? largeBaseGeo : smallBaseGeo, padMat);
      base.position.set(x, 0.08, z);
      this.group.add(base);

      const orb = new THREE.Mesh(isLarge ? largeOrbGeo : smallOrbGeo, isLarge ? largeOrbMat : smallOrbMat);
      orb.position.set(x, isLarge ? 1.35 : 0.65, z);
      this.group.add(orb);

      this.pads.push({
        x,
        z,
        isLarge,
        amount: isLarge ? 100 : 15,
        respawnTime: isLarge ? 10.0 : 4.0,
        cooldown: 0,
        active: true,
        baseMesh: base,
        orbMesh: orb,
      });
    };

    // 6 Large 100-Boost Orbs (4 corners + 2 midfield sides)
    const largeCoords: [number, number][] = [
      [-35, -52],
      [35, -52],
      [-35, 52],
      [35, 52],
      [-38, 0],
      [38, 0],
    ];
    for (const [x, z] of largeCoords) {
      addPad(x, z, true);
    }

    // 22 Small 15-Boost Pads (symmetrical lanes & kickoff arcs)
    const smallCoords: [number, number][] = [
      [0, -48],
      [-14, -44],
      [14, -44],
      [-24, -32],
      [0, -30],
      [24, -32],
      [-16, -18],
      [16, -18],
      [-28, -12],
      [28, -12],
      [-14, 0],
      [14, 0],
      [-28, 12],
      [28, 12],
      [-16, 18],
      [16, 18],
      [-24, 32],
      [0, 30],
      [24, 32],
      [-14, 44],
      [14, 44],
      [0, 48],
    ];
    for (const [x, z] of smallCoords) {
      addPad(x, z, false);
    }
  }

  public resetAll(): void {
    for (const p of this.pads) {
      p.active = true;
      p.cooldown = 0;
      p.orbMesh.visible = true;
    }
  }

  public update(dt: number, timeSec: number, cars: CarController[]): void {
    for (const p of this.pads) {
      if (!p.active) {
        p.cooldown -= dt;
        if (p.cooldown <= 0) {
          p.active = true;
          p.orbMesh.visible = true;
        }
        continue;
      }

      // Bob and spin active orbs
      p.orbMesh.rotation.y = timeSec * (p.isLarge ? 2.1 : 2.8);
      p.orbMesh.position.y = (p.isLarge ? 1.35 : 0.68) + Math.sin(timeSec * 3.5 + p.x) * 0.14;

      const pickupRadiusSq = p.isLarge ? 3.2 * 3.2 : 2.4 * 2.4;
      for (const car of cars) {
        if (car.unlimitedBoost || car.boost >= 99.5) continue;
        car.getPosition(this.tmpCarPos);
        if (this.tmpCarPos.y > 3.2) continue;

        const dx = this.tmpCarPos.x - p.x;
        const dz = this.tmpCarPos.z - p.z;
        if (dx * dx + dz * dz <= pickupRadiusSq) {
          car.boost = Math.min(100, car.boost + p.amount);
          p.active = false;
          p.cooldown = p.respawnTime;
          p.orbMesh.visible = false;
          this.particles.emitBoostPickup(p.x, 0.5, p.z, p.isLarge);
          if (car.isPlayer) {
            this.audio.playBoostPickup(p.isLarge);
          }
          break;
        }
      }
    }
  }

  public getNearestActivePad(
    pos: THREE.Vector3,
    preferLarge: boolean
  ): { x: number; z: number } | null {
    let best: BoostPad | null = null;
    let bestDistSq = Infinity;
    for (const p of this.pads) {
      if (!p.active) continue;
      if (preferLarge && !p.isLarge) continue;
      const d = (p.x - pos.x) ** 2 + (p.z - pos.z) ** 2;
      if (d < bestDistSq) {
        bestDistSq = d;
        best = p;
      }
    }
    if (!best && preferLarge) {
      return this.getNearestActivePad(pos, false);
    }
    return best ? { x: best.x, z: best.z } : null;
  }

  public dispose(): void {
    this.scene.remove(this.group);
    for (const d of this.disposables) d.dispose();
  }
}
