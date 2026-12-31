import * as THREE from 'three';
import { GameSettings } from '../types/game';

export type CameraMode = 'chase' | 'ball' | 'menu' | 'garage';

export class CameraController {
  public ballCamEnabled = false;
  public mode: CameraMode = 'menu';

  private smoothPos = new THREE.Vector3(0, 12, -26);
  private smoothLook = new THREE.Vector3(0, 2, 0);
  private smoothedYawDir = new THREE.Vector3(0, 0, 1);
  private ballCamBlend = 0; // 0 = chase, 1 = ball cam
  private shakeIntensity = 0;
  private menuAngle = 0;
  private garageOrbitYaw = 0.65;
  private garageOrbitPitch = 0.24;

  // Scratch vectors (zero per-frame allocations)
  private readonly tmpTargetPos = new THREE.Vector3();
  private readonly tmpTargetLook = new THREE.Vector3();
  private readonly tmpChaseDir = new THREE.Vector3();
  private readonly tmpBallDir = new THREE.Vector3();
  private readonly tmpDesiredDir = new THREE.Vector3();
  private readonly tmpChaseLook = new THREE.Vector3();
  private readonly tmpBallLook = new THREE.Vector3();

  constructor(private camera: THREE.PerspectiveCamera, private settings: GameSettings) {}

  public toggleBallCam(): boolean {
    this.ballCamEnabled = !this.ballCamEnabled;
    this.mode = this.ballCamEnabled ? 'ball' : 'chase';
    return this.ballCamEnabled;
  }

  public setMode(mode: CameraMode): void {
    this.mode = mode;
    if (mode === 'chase') this.ballCamEnabled = false;
    if (mode === 'ball') this.ballCamEnabled = true;
  }

  public addShake(amount: number): void {
    if (!this.settings.cameraShake) return;
    this.shakeIntensity = Math.min(1.6, this.shakeIntensity + amount);
  }

  public adjustGarageOrbit(deltaYaw: number, deltaPitch: number): void {
    this.garageOrbitYaw += deltaYaw;
    this.garageOrbitPitch = THREE.MathUtils.clamp(this.garageOrbitPitch + deltaPitch, 0.08, 0.65);
  }

  public snapToCar(carPos: THREE.Vector3, carForward: THREE.Vector3): void {
    const flatFwd = new THREE.Vector3(carForward.x, 0, carForward.z);
    if (flatFwd.lengthSq() < 0.01) flatFwd.set(0, 0, 1);
    flatFwd.normalize();
    this.smoothedYawDir.copy(flatFwd);
    this.ballCamBlend = this.ballCamEnabled ? 1 : 0;

    const dist = this.settings.cameraDistance;
    this.smoothPos.set(
      carPos.x - flatFwd.x * dist,
      carPos.y + 4.4,
      carPos.z - flatFwd.z * dist
    );
    this.smoothLook.set(
      carPos.x + flatFwd.x * 10,
      carPos.y + 1.5,
      carPos.z + flatFwd.z * 10
    );
    this.camera.position.copy(this.smoothPos);
    this.camera.lookAt(this.smoothLook);
  }

  public update(
    dt: number,
    carPos: THREE.Vector3,
    carVel: THREE.Vector3,
    carForward: THREE.Vector3,
    carSpeed: number,
    ballPos: THREE.Vector3
  ): void {
    if (this.mode === 'menu') {
      this.menuAngle += dt * 0.16;
      const radius = 58;
      this.camera.position.set(
        Math.sin(this.menuAngle) * radius,
        22 + Math.sin(this.menuAngle * 1.5) * 4,
        Math.cos(this.menuAngle) * radius * 1.25
      );
      this.camera.lookAt(0, 4, 0);
      const fovLerp = 1 - Math.exp(-5 * dt);
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, 60, fovLerp);
      this.camera.updateProjectionMatrix();
      return;
    }

    if (this.mode === 'garage') {
      const dist = 8.4;
      const cx = carPos.x + Math.sin(this.garageOrbitYaw) * Math.cos(this.garageOrbitPitch) * dist;
      const cy = carPos.y + Math.sin(this.garageOrbitPitch) * dist + 0.9;
      const cz = carPos.z + Math.cos(this.garageOrbitYaw) * Math.cos(this.garageOrbitPitch) * dist;
      this.camera.position.lerp(this.tmpTargetPos.set(cx, cy, cz), 1 - Math.exp(-10 * dt));
      this.camera.lookAt(carPos.x, carPos.y + 0.65, carPos.z);
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, 46, 1 - Math.exp(-6 * dt));
      this.camera.updateProjectionMatrix();
      return;
    }

    // Smoothly blend between Chase Cam (0) and Ball Cam (1)
    const targetBlend = this.ballCamEnabled ? 1 : 0;
    this.ballCamBlend += (targetBlend - this.ballCamBlend) * (1 - Math.exp(-11 * dt));

    const baseDist = this.settings.cameraDistance + Math.min(2.6, (carSpeed / 50) * 2.6);
    const height = 4.2 + (this.settings.cameraDistance - 11) * 0.25 + this.ballCamBlend * 0.55;

    // Chase direction
    const flatVelSq = carVel.x * carVel.x + carVel.z * carVel.z;
    if (flatVelSq > 25) {
      this.tmpChaseDir.set(carVel.x, 0, carVel.z).normalize();
    } else {
      this.tmpChaseDir.set(carForward.x, 0, carForward.z);
      if (this.tmpChaseDir.lengthSq() < 0.05) this.tmpChaseDir.copy(this.smoothedYawDir);
      else this.tmpChaseDir.normalize();
    }

    // Ball-cam direction
    this.tmpBallDir.subVectors(ballPos, carPos);
    this.tmpBallDir.y = 0;
    const ballDistance = this.tmpBallDir.length();
    if (ballDistance < 2.0) {
      this.tmpBallDir.copy(this.tmpChaseDir);
    } else {
      this.tmpBallDir.normalize();
    }

    this.tmpDesiredDir.lerpVectors(this.tmpChaseDir, this.tmpBallDir, this.ballCamBlend).normalize();
    this.smoothedYawDir.lerp(this.tmpDesiredDir, 1 - Math.exp(-13 * dt)).normalize();
    const ballCamPullback = this.ballCamBlend * THREE.MathUtils.clamp((ballDistance - 16) * 0.11, 0, 4.5);
    const dist = baseDist + ballCamPullback;

    this.tmpTargetPos.set(
      THREE.MathUtils.clamp(carPos.x - this.smoothedYawDir.x * dist, -41.5, 41.5),
      Math.max(2.0, Math.min(31.5, carPos.y + height)),
      THREE.MathUtils.clamp(carPos.z - this.smoothedYawDir.z * dist, -61.5, 61.5)
    );

    this.tmpChaseLook.set(
      carPos.x + this.smoothedYawDir.x * 11,
      carPos.y + 1.4,
      carPos.z + this.smoothedYawDir.z * 11
    );
    this.tmpBallLook.lerpVectors(carPos, ballPos, 0.84);
    this.tmpBallLook.y = Math.max(1.2, this.tmpBallLook.y);
    this.tmpTargetLook.lerpVectors(this.tmpChaseLook, this.tmpBallLook, this.ballCamBlend);

    const posLerp = 1 - Math.exp(-14 * dt);
    const lookLerp = 1 - Math.exp(-17 * dt);
    this.smoothPos.lerp(this.tmpTargetPos, posLerp);
    this.smoothLook.lerp(this.tmpTargetLook, lookLerp);

    this.camera.position.copy(this.smoothPos);
    if (this.shakeIntensity > 0.01) {
      this.camera.position.x += (Math.random() - 0.5) * this.shakeIntensity;
      this.camera.position.y += (Math.random() - 0.5) * this.shakeIntensity;
      this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 3.8);
    }

    this.camera.lookAt(this.smoothLook);

    // Dynamic speed FOV widening
    const targetFov = this.settings.cameraFov + Math.min(13, (carSpeed / 50) * 13);
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, 1 - Math.exp(-8 * dt));
      this.camera.updateProjectionMatrix();
    }
  }
}
