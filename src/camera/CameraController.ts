import * as THREE from 'three';
import { GameSettings } from '../types/game';

export type CameraMode = 'chase' | 'ball' | 'menu' | 'garage';

export class CameraController {
  public ballCamEnabled = false;
  public mode: CameraMode = 'menu';

  private smoothPos = new THREE.Vector3(0, 12, -26);
  private smoothLook = new THREE.Vector3(0, 2, 0);
  private smoothedYawDir = new THREE.Vector3(0, 0, 1);
  private shakeIntensity = 0;
  private menuAngle = 0;
  private garageOrbitYaw = 0.65;
  private garageOrbitPitch = 0.24;

  // Scratch vectors (zero per-frame allocations)
  private readonly tmpTargetPos = new THREE.Vector3();
  private readonly tmpTargetLook = new THREE.Vector3();
  private readonly tmpDesiredDir = new THREE.Vector3();
  private readonly tmpFlatBallDelta = new THREE.Vector3();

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
    this.shakeIntensity = Math.min(1.8, this.shakeIntensity + amount);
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

    const dist = this.settings.cameraDistance;
    this.smoothPos.copy(carPos).addScaledVector(flatFwd, -dist).add(new THREE.Vector3(0, 4.4, 0));
    this.smoothLook.copy(carPos).addScaledVector(flatFwd, 10).add(new THREE.Vector3(0, 1.5, 0));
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
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, 60, Math.min(1, 5 * dt));
      this.camera.updateProjectionMatrix();
      return;
    }

    if (this.mode === 'garage') {
      const dist = 8.4;
      const cx = carPos.x + Math.sin(this.garageOrbitYaw) * Math.cos(this.garageOrbitPitch) * dist;
      const cy = carPos.y + Math.sin(this.garageOrbitPitch) * dist + 0.9;
      const cz = carPos.z + Math.cos(this.garageOrbitYaw) * Math.cos(this.garageOrbitPitch) * dist;
      this.camera.position.lerp(this.tmpTargetPos.set(cx, cy, cz), Math.min(1, 10 * dt));
      this.camera.lookAt(carPos.x, carPos.y + 0.65, carPos.z);
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, 46, Math.min(1, 6 * dt));
      this.camera.updateProjectionMatrix();
      return;
    }

    const dist = this.settings.cameraDistance + Math.min(2.6, (carSpeed / 58) * 2.6);
    const height = 4.2 + (this.settings.cameraDistance - 11) * 0.25;

    if (this.ballCamEnabled) {
      // Ball-cam: follow the ball while keeping the car between the camera and ball.
      // This is deliberately less responsive than the chase camera so the view
      // does not whip around when the ball crosses in front of the car.
      this.tmpFlatBallDelta.subVectors(ballPos, carPos);
      this.tmpFlatBallDelta.y = 0;
      if (this.tmpFlatBallDelta.lengthSq() < 1.0) {
        this.tmpDesiredDir.set(carForward.x, 0, carForward.z);
        if (this.tmpDesiredDir.lengthSq() < 0.05) this.tmpDesiredDir.copy(this.smoothedYawDir);
        this.tmpDesiredDir.normalize();
      } else {
        this.tmpDesiredDir.copy(this.tmpFlatBallDelta).normalize();
      }

      this.smoothedYawDir.lerp(this.tmpDesiredDir, Math.min(1, 5.5 * dt)).normalize();

      const ballDistance = this.tmpFlatBallDelta.length();
      const farBallExtra = THREE.MathUtils.clamp((ballDistance - 18) * 0.055, 0, 2.2);
      const ballCamDist = dist + farBallExtra;
      const ballCamHeight =
        height + 0.8 + THREE.MathUtils.clamp((ballPos.y - carPos.y) * 0.08, -0.5, 2.0);

      this.tmpTargetPos
        .copy(carPos)
        .addScaledVector(this.smoothedYawDir, -ballCamDist)
        .add(new THREE.Vector3(0, ballCamHeight, 0));

      // Keep the camera clear of the arena walls and above the pitch.
      this.tmpTargetPos.y = Math.max(2.0, Math.min(31.5, this.tmpTargetPos.y));
      this.tmpTargetPos.x = THREE.MathUtils.clamp(this.tmpTargetPos.x, -41.5, 41.5);
      this.tmpTargetPos.z = THREE.MathUtils.clamp(this.tmpTargetPos.z, -61.5, 61.5);

      // Rocket-League-style ball cam keeps the ball as the principal aim point.
      this.tmpTargetLook.copy(ballPos);
      this.tmpTargetLook.y = THREE.MathUtils.clamp(this.tmpTargetLook.y, 1.2, 28);
    } else {
      // Standard Chase Cam: blend velocity direction (when moving) and car forward
      const flatVelSq = carVel.x * carVel.x + carVel.z * carVel.z;
      if (flatVelSq > 25) {
        this.tmpDesiredDir.set(carVel.x, 0, carVel.z).normalize();
      } else {
        this.tmpDesiredDir.set(carForward.x, 0, carForward.z);
        if (this.tmpDesiredDir.lengthSq() < 0.05) this.tmpDesiredDir.copy(this.smoothedYawDir);
        else this.tmpDesiredDir.normalize();
      }

      this.smoothedYawDir.lerp(this.tmpDesiredDir, Math.min(1, 7.5 * dt)).normalize();

      this.tmpTargetPos
        .copy(carPos)
        .addScaledVector(this.smoothedYawDir, -dist)
        .add(new THREE.Vector3(0, height, 0));
      this.tmpTargetPos.y = Math.max(2.0, Math.min(31.5, this.tmpTargetPos.y));
      this.tmpTargetPos.x = THREE.MathUtils.clamp(this.tmpTargetPos.x, -41.5, 41.5);
      this.tmpTargetPos.z = THREE.MathUtils.clamp(this.tmpTargetPos.z, -61.5, 61.5);

      // Slightly bias look toward ball if ball is nearby in front, otherwise look ahead of car
      this.tmpTargetLook
        .copy(carPos)
        .addScaledVector(this.smoothedYawDir, 11)
        .add(new THREE.Vector3(0, 1.4, 0));
    }

    const posLerp = Math.min(1, (this.ballCamEnabled ? 8.5 : 11) * dt);
    const lookLerp = Math.min(1, (this.ballCamEnabled ? 9.5 : 14) * dt);
    this.smoothPos.lerp(this.tmpTargetPos, posLerp);
    this.smoothLook.lerp(this.tmpTargetLook, lookLerp);

    // Apply subtle impact camera shake
    this.camera.position.copy(this.smoothPos);
    if (this.shakeIntensity > 0.01) {
      this.camera.position.x += (Math.random() - 0.5) * this.shakeIntensity;
      this.camera.position.y += (Math.random() - 0.5) * this.shakeIntensity;
      this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 3.8);
    }

    this.camera.lookAt(this.smoothLook);

    // Dynamic speed FOV widening
    const ballCamFov = this.ballCamEnabled ? 2.5 : 0;
    const targetFov =
      this.settings.cameraFov +
      ballCamFov +
      Math.min(12, (carSpeed / 58) * 12);
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, Math.min(1, 7 * dt));
      this.camera.updateProjectionMatrix();
    }
  }
}
