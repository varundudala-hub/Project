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
  private groundMarker: THREE.Mesh;
  private groundMarkerMat: THREE.MeshBasicMaterial;

  public lastTouchTeam: Team | null = null;
  public lastTouchCarName = '';
  public lastTouchTime = 0;

  private disposables: Array<{ dispose: () => void }> = [];

  constructor(private scene: THREE.Scene, private physics: PhysicsManager) {
    this.mesh = new THREE.Group();

    const tex = this.createSoccerTexture();
    const sphereGeo = this.track(new THREE.SphereGeometry(this.radius, 32, 24));
    const sphereMat = this.track(
      new THREE.MeshStandardMaterial({
        map: tex,
        roughness: 0.34,
        metalness: 0.45,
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
        emissiveIntensity: 0.9,
        wireframe: true,
      })
    );
    const cage = new THREE.Mesh(cageGeo, this.coreGlowMat);
    this.mesh.add(cage);

    scene.add(this.mesh);

    // Ground height target ring directly below the ball
    const markerGeo = this.track(new THREE.RingGeometry(this.radius * 0.78, this.radius * 0.98, 32));
    markerGeo.rotateX(-Math.PI / 2);
    this.groundMarkerMat = this.track(
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.45,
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

  private createSoccerTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = '#dce7f5';
    ctx.fillRect(0, 0, 512, 512);

    ctx.fillStyle = '#182438';
    const cols = 6;
    const rows = 4;
    const cw = 512 / cols;
    const ch = 512 / rows;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if ((r + c) % 2 === 0) {
          const cx = c * cw + cw * 0.5;
          const cy = r * ch + ch * 0.5;
          ctx.beginPath();
          for (let i = 0; i < 6; i++) {
            const a = (i / 6) * Math.PI * 2;
            const px = cx + Math.cos(a) * (cw * 0.36);
            const py = cy + Math.sin(a) * (ch * 0.36);
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.closePath();
          ctx.fill();
        }
      }
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return this.track(tex);
  }

  private createPhysicsBody(): void {
    const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(0, this.radius + 0.2, 0)
      .setLinearDamping(0.08)
      .setAngularDamping(0.28)
      .setCcdEnabled(true);

    this.body = this.physics.world.createRigidBody(bodyDesc);

    const colDesc = RAPIER.ColliderDesc.ball(this.radius)
      .setDensity(0.28) // Lighter than car so cars launch the ball crisply!
      .setRestitution(0.78)
      .setFriction(0.42)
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
    this.lastTouchTeam = null;
    this.lastTouchCarName = '';
    this.setGlowTeam(null);
    this.syncVisuals();
  }

  public setGlowTeam(team: Team | null): void {
    const hex = team === 'blue' ? 0x1b8cff : team === 'orange' ? 0xff6b1a : 0x24f0ff;
    this.coreGlowMat.color.setHex(hex);
    this.coreGlowMat.emissive.setHex(hex);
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

  public stepPhysics(dt: number): void {
    // Clamp absurdly high ball velocities and add slight gravity compensation so aerial passes hang nicely
    const v = this.body.linvel();
    const spd = Math.hypot(v.x, v.y, v.z);
    if (spd > 78) {
      const scale = 78 / spd;
      this.body.setLinvel({ x: v.x * scale, y: v.y * scale, z: v.z * scale }, true);
    }
    // Slight upward float factor vs car gravity (-22 vs effective -15.5 on ball for Rocket League hangtime!)
    const mass = this.body.mass();
    this.body.applyImpulse({ x: 0, y: 6.5 * mass * dt, z: 0 }, true);
  }

  public syncVisuals(): void {
    const t = this.body.translation();
    const r = this.body.rotation();
    this.mesh.position.set(t.x, t.y, t.z);
    this.mesh.quaternion.set(r.x, r.y, r.z, r.w);

    this.groundMarker.position.set(t.x, 0.04, t.z);
    const heightScale = Math.max(0.42, 1 - (t.y - this.radius) / 28);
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
