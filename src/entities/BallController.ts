import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { Team } from '../types/game';
import { COLLISION_GROUP, makeCollisionGroups, PhysicsManager } from '../core/PhysicsManager';

export class BallController {
  public readonly radius = 2.65;
  public body!: RAPIER.RigidBody;
  public collider!: RAPIER.Collider;
  public mesh: THREE.Group;
  private ballSphere: THREE.Mesh;
  private coreGlowMat: THREE.MeshStandardMaterial;
  private auraMesh: THREE.Mesh;
  private auraMat: THREE.MeshBasicMaterial;
  private groundMarker: THREE.Mesh;
  private groundMarkerMat: THREE.MeshBasicMaterial;

  public lastTouchTeam: Team | null = null;
  public lastTouchCarName = '';
  public lastTouchTime = 0;

  // Sub-step interpolation state
  private prevPos = new THREE.Vector3(0, 2.85, 0);
  private prevQuat = new THREE.Quaternion();
  private currPos = new THREE.Vector3(0, 2.85, 0);
  private currQuat = new THREE.Quaternion();

  private disposables: Array<{ dispose: () => void }> = [];
  private readonly tmpDribbleCarPos = new THREE.Vector3();
  private readonly tmpDribbleCarVel = new THREE.Vector3();
  private readonly tmpDribbleCarFwd = new THREE.Vector3();

  constructor(private scene: THREE.Scene, private physics: PhysicsManager) {
    this.mesh = new THREE.Group();

    const { map, bumpMap } = this.createSoccerTextures();
    const sphereGeo = this.track(new THREE.SphereGeometry(this.radius, 192, 128));
    const sphereMat = this.track(
      new THREE.MeshPhysicalMaterial({
        map,
        bumpMap,
        bumpScale: 0.06,
        // Sinks the panel seams into the hull without changing the collision radius.
        displacementMap: bumpMap,
        displacementScale: 0.11,
        displacementBias: -0.11,
        roughness: 0.28,
        metalness: 0.52,
        clearcoat: 0.85,
        clearcoatRoughness: 0.12,
      })
    );
    this.ballSphere = new THREE.Mesh(sphereGeo, sphereMat);
    this.ballSphere.castShadow = true;
    this.ballSphere.receiveShadow = true;
    this.mesh.add(this.ballSphere);

    // Glowing futuristic geodesic wireframe shell
    const cageGeo = this.track(new THREE.IcosahedronGeometry(this.radius * 1.008, 1));
    this.coreGlowMat = this.track(
      new THREE.MeshStandardMaterial({
        color: 0x24f0ff,
        emissive: 0x24f0ff,
        emissiveIntensity: 1.1,
        wireframe: true,
      })
    );
    const cage = new THREE.Mesh(cageGeo, this.coreGlowMat);
    this.mesh.add(cage);

    // Speed aura shell (glows brightly on powerful strikes)
    const auraGeo = this.track(new THREE.SphereGeometry(this.radius * 1.1, 24, 18));
    this.auraMat = this.track(
      new THREE.MeshBasicMaterial({
        color: 0x24f0ff,
        transparent: true,
        opacity: 0.0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.auraMesh = new THREE.Mesh(auraGeo, this.auraMat);
    this.mesh.add(this.auraMesh);

    scene.add(this.mesh);

    // Ground height target ring directly below the ball
    const markerGeo = this.track(new THREE.RingGeometry(this.radius * 0.78, this.radius * 0.98, 36));
    markerGeo.rotateX(-Math.PI / 2);
    this.groundMarkerMat = this.track(
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.5,
        depthWrite: false,
      })
    );
    this.groundMarker = new THREE.Mesh(markerGeo, this.groundMarkerMat);
    this.groundMarker.position.y = 0.04;
    scene.add(this.groundMarker);

    this.createPhysicsBody();
  }

  private track<T extends { dispose: () => void }>(d: T): T {
    this.disposables.push(d);
    return d;
  }

  private createSoccerTextures(): {
    map: THREE.CanvasTexture;
    bumpMap: THREE.CanvasTexture;
  } {
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 1024;
    const ctx = canvas.getContext('2d')!;

    const bCanvas = document.createElement('canvas');
    bCanvas.width = 1024;
    bCanvas.height = 1024;
    const bCtx = bCanvas.getContext('2d')!;

    ctx.fillStyle = '#e2ecf8';
    ctx.fillRect(0, 0, 1024, 1024);

    bCtx.fillStyle = '#ffffff';
    bCtx.fillRect(0, 0, 1024, 1024);

    const cols = 8;
    const rows = 5;
    const cw = 1024 / cols;
    const ch = 1024 / rows;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const cx = c * cw + cw * 0.5;
        const cy = r * ch + ch * 0.5;

        const drawHex = (targetCtx: CanvasRenderingContext2D, radScale: number) => {
          targetCtx.beginPath();
          for (let i = 0; i < 6; i++) {
            const a = (i / 6) * Math.PI * 2;
            const px = cx + Math.cos(a) * (cw * radScale);
            const py = cy + Math.sin(a) * (ch * radScale);
            if (i === 0) targetCtx.moveTo(px, py);
            else targetCtx.lineTo(px, py);
          }
          targetCtx.closePath();
        };

        if ((r + c) % 2 === 0) {
          drawHex(ctx, 0.37);
          ctx.fillStyle = '#182438';
          ctx.fill();
        }

        // Panel seam grooves in bump map
        drawHex(bCtx, 0.41);
        bCtx.strokeStyle = '#333333';
        bCtx.lineWidth = 6;
        bCtx.stroke();
      }
    }

    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 8;

    const bumpMap = new THREE.CanvasTexture(bCanvas);
    bumpMap.anisotropy = 4;

    return { map: this.track(map), bumpMap: this.track(bumpMap) };
  }

  private createPhysicsBody(): void {
    const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(0, this.radius + 0.2, 0)
      .setLinearDamping(0.11)
      .setAngularDamping(0.42)
      .setCcdEnabled(true);

    this.body = this.physics.world.createRigidBody(bodyDesc);

    const colDesc = RAPIER.ColliderDesc.ball(this.radius)
      .setDensity(0.25)
      .setRestitution(0.48)
      .setFriction(0.48)
      .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS)
      .setCollisionGroups(
        makeCollisionGroups(
          COLLISION_GROUP.BALL,
          COLLISION_GROUP.ARENA | COLLISION_GROUP.CAR | COLLISION_GROUP.SENSOR
        )
      );

    this.collider = this.physics.world.createCollider(colDesc, this.body);
  }

  public resetTo(x: number, y: number, z: number, vx = 0, vy = 0, vz = 0): void {
    this.body.setTranslation({ x, y, z }, true);
    this.body.setLinvel({ x: vx, y: vy, z: vz }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.prevPos.set(x, y, z);
    this.currPos.set(x, y, z);
    this.prevQuat.identity();
    this.currQuat.identity();
    this.lastTouchTeam = null;
    this.lastTouchCarName = '';
    this.setGlowTeam(null);
    this.syncVisuals(1);
  }

  public setGlowTeam(team: Team | null): void {
    const hex = team === 'blue' ? 0x1b8cff : team === 'orange' ? 0xff6b1a : 0x24f0ff;
    this.coreGlowMat.color.setHex(hex);
    this.coreGlowMat.emissive.setHex(hex);
    this.auraMat.color.setHex(hex);
    this.groundMarkerMat.color.setHex(hex);
  }

  public registerTouch(team: Team, carName: string): void {
    this.lastTouchTeam = team;
    this.lastTouchCarName = carName;
    this.lastTouchTime = performance.now();
    this.setGlowTeam(team);
  }

  public getPosition(out: THREE.Vector3): THREE.Vector3 {
    const t = this.body.translation();
    return out.set(t.x, t.y, t.z);
  }

  public getVelocity(out: THREE.Vector3): THREE.Vector3 {
    const v = this.body.linvel();
    return out.set(v.x, v.y, v.z);
  }

  public capturePrevState(): void {
    const t = this.body.translation();
    const r = this.body.rotation();
    this.prevPos.set(t.x, t.y, t.z);
    this.prevQuat.set(r.x, r.y, r.z, r.w);
  }

  public stepPhysics(dt: number): void {
    const v = this.body.linvel();
    const av = this.body.angvel();
    const spd = Math.hypot(v.x, v.y, v.z);
    if (spd > 78) {
      const scale = 78 / spd;
      this.body.setLinvel({ x: v.x * scale, y: v.y * scale, z: v.z * scale }, true);
    }

    const mass = this.body.mass();
    // Keep the ball's arc floaty enough to make controlled touches easier.
    // Plus subtle Magnus curve force when ball spins rapidly in flight
    const magnusX = (av.y * v.z - av.z * v.y) * 0.045 * mass * dt;
    const magnusZ = (av.x * v.y - av.y * v.x) * 0.045 * mass * dt;
    this.body.applyImpulse({ x: magnusX, y: 8.2 * mass * dt, z: magnusZ }, true);
  }

  public applyDribbleAssist(
    dt: number,
    cars: ReadonlyArray<{
      dribbleAssistEnabled: boolean;
      isGrounded: boolean;
      isBoosting: boolean;
      isFlipping: () => boolean;
      getPosition: (out: THREE.Vector3) => THREE.Vector3;
      getVelocity: (out: THREE.Vector3) => THREE.Vector3;
      getForward: (out: THREE.Vector3) => THREE.Vector3;
    }>
  ): void {
    const bt = this.body.translation();
    const bv = this.body.linvel();
    const mass = this.body.mass();
    const carPos = this.tmpDribbleCarPos;
    const carVel = this.tmpDribbleCarVel;
    const carFwd = this.tmpDribbleCarFwd;

    for (const car of cars) {
      if (!car.dribbleAssistEnabled || !car.isGrounded || car.isFlipping()) continue;
      car.getPosition(carPos);
      car.getVelocity(carVel);
      car.getForward(carFwd);

      const dx = bt.x - carPos.x;
      const dy = bt.y - carPos.y;
      const dz = bt.z - carPos.z;
      const horizDist = Math.hypot(dx, dz);
      const relVx = bv.x - carVel.x;
      const relVz = bv.z - carVel.z;
      const relHorizSpeed = Math.hypot(relVx, relVz);

      // 1. Roof-carry stabilization (keeps ball cradled on roof/hood for dribbles & flicks)
      if (horizDist < 2.8 && dy > 2.2 && dy < 4.1 && relHorizSpeed < 14.0) {
        const carryX = carPos.x + carFwd.x * 0.45;
        const carryZ = carPos.z + carFwd.z * 0.45;
        const pullX = (carryX - bt.x) * 10 - relVx * 4.5;
        const pullZ = (carryZ - bt.z) * 10 - relVz * 4.5;
        const targetY = carPos.y + this.radius + 0.75;
        const pullY = (targetY - bt.y) * 9 - (bv.y - carVel.y) * 4.5;
        this.body.applyImpulse(
          { x: pullX * mass * dt, y: pullY * mass * dt, z: pullZ * mass * dt },
          true
        );
        break;
      }

      // 2. Ground front-bumper cradle (prevents ball squirting away on gentle turns)
      if (bt.y < this.radius + 0.9 && horizDist > 1.6 && horizDist < 4.9 && relHorizSpeed < 12.0 && !car.isBoosting) {
        const dirX = dx / horizDist;
        const dirZ = dz / horizDist;
        const fwdDot = dirX * carFwd.x + dirZ * carFwd.z;
        if (fwdDot > 0.58) {
          const targetX = carPos.x + carFwd.x * 3.65;
          const targetZ = carPos.z + carFwd.z * 3.65;
          const guideX = (targetX - bt.x) * 3.4 - relVx * 2.5;
          const guideZ = (targetZ - bt.z) * 3.4 - relVz * 2.5;
          this.body.applyImpulse({ x: guideX * mass * dt, y: 0, z: guideZ * mass * dt }, true);
          break;
        }
      }
    }
  }

  public syncVisuals(alpha = 1): void {
    const t = this.body.translation();
    const r = this.body.rotation();
    const v = this.body.linvel();

    this.currPos.set(t.x, t.y, t.z);
    this.currQuat.set(r.x, r.y, r.z, r.w);

    const a = THREE.MathUtils.clamp(alpha, 0, 1);
    this.mesh.position.lerpVectors(this.prevPos, this.currPos, a);
    this.mesh.quaternion.slerpQuaternions(this.prevQuat, this.currQuat, a);

    // Power-shot aura glow proportional to ball speed
    const spd = Math.hypot(v.x, v.y, v.z);
    this.auraMat.opacity = spd > 22 ? Math.min(0.28, ((spd - 22) / 45) * 0.28) : 0;

    this.groundMarker.position.set(this.mesh.position.x, 0.04, this.mesh.position.z);
    const heightScale = Math.max(0.42, 1 - (this.mesh.position.y - this.radius) / 28);
    this.groundMarker.scale.setScalar(heightScale);
    this.groundMarkerMat.opacity = 0.55 * heightScale;
  }

  public dispose(): void {
    this.scene.remove(this.mesh);
    this.scene.remove(this.groundMarker);
    for (const d of this.disposables) d.dispose();
    if (this.body) {
      this.physics.world.removeRigidBody(this.body);
    }
  }
}
