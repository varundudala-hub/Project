import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { CarCustomization, CarInput, Team } from '../types/game';
import { COLLISION_GROUP, makeCollisionGroups, PhysicsManager } from '../core/PhysicsManager';
import { ParticleManager } from '../core/ParticleManager';
import { AudioManager } from '../core/AudioManager';
import { buildCarVisuals, BuiltCarVisuals } from './CarMeshFactory';

export class CarController {
  public readonly id: string;
  public readonly name: string;
  public readonly team: Team;
  public readonly isPlayer: boolean;
  public dribbleAssistEnabled: boolean;

  public body!: RAPIER.RigidBody;
  public collider!: RAPIER.Collider;
  public group = new THREE.Group();
  private visuals: BuiltCarVisuals;

  public boost = 33;
  public unlimitedBoost = false;
  public isGrounded = false;
  public isSupersonic = false;
  public isBoosting = false;
  public isDrifting = false;
  public speed = 0; // m/s
  public forwardSpeed = 0;

  // Jump / Flip state
  private coyoteTimer = 0;
  private jumpHoldTimer = 0;
  private hasDoubleJump = false;
  private doubleJumpWindow = 0;
  private flipTimer = 0;
  private flipTorqueLocal = new THREE.Vector3();

  // Visual suspension / body roll state
  private customization: CarCustomization;
  private wheelSpinAngle = 0;
  private visualSteerAngle = 0;
  private visualPitch = 0;
  private visualRoll = 0;
  private driftBlend = 0;
  private lastThrottleInput = 0;
  private lastSteerInput = 0;

  // Sub-step interpolation state
  private prevPos = new THREE.Vector3();
  private prevQuat = new THREE.Quaternion();
  private currPos = new THREE.Vector3();
  private currQuat = new THREE.Quaternion();

  // Reusable scratch objects (zero per-substep allocations)
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpVel = new THREE.Vector3();
  private readonly tmpAngVel = new THREE.Vector3();
  private readonly tmpForward = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3();
  private readonly tmpLeft = new THREE.Vector3();
  private readonly tmpRayOrigin = new THREE.Vector3();
  private readonly tmpRayDir = new THREE.Vector3();
  private readonly tmpAvgNormal = new THREE.Vector3();
  private readonly tmpExhaustPos = new THREE.Vector3();
  private readonly tmpWheelRel = new THREE.Vector3();
  private readonly tmpWheelVel = new THREE.Vector3();
  private readonly tmpAlignAxis = new THREE.Vector3();
  private readonly tmpFlatFwd = new THREE.Vector3();
  private readonly tmpFlatLeft = new THREE.Vector3();
  private readonly tmpDodgeDir = new THREE.Vector3();
  private readonly tmpWorldSpin = new THREE.Vector3();
  private readonly tmpHitNormal = new THREE.Vector3();
  private readonly tmpUpWorld = new THREE.Vector3(0, 1, 0);

  private readonly wheelLocalOrigins: [number, number, number][] = [
    [1.02, -0.05, 1.35],
    [-1.02, -0.05, 1.35],
    [1.02, -0.05, -1.35],
    [-1.02, -0.05, -1.35],
  ];

  constructor(
    id: string,
    name: string,
    team: Team,
    isPlayer: boolean,
    customization: CarCustomization,
    scene: THREE.Scene,
    private physics: PhysicsManager,
    private particles: ParticleManager,
    private audio: AudioManager
  ) {
    this.id = id;
    this.name = name;
    this.team = team;
    this.isPlayer = isPlayer;
    this.dribbleAssistEnabled = isPlayer;
    this.customization = customization;

    this.visuals = buildCarVisuals(customization, team);
    this.visuals.root.position.y = -0.56;
    this.group.add(this.visuals.root);
    scene.add(this.group);

    this.createPhysicsBody(0, 0.75, 0, 0);
  }

  private createPhysicsBody(x: number, y: number, z: number, yaw: number): void {
    const q = new THREE.Quaternion().setFromAxisAngle(this.tmpUpWorld, yaw);
    const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(x, y, z)
      .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
      .setLinearDamping(0.05)
      .setAngularDamping(1.65)
      .setCcdEnabled(true);

    this.body = this.physics.world.createRigidBody(bodyDesc);

    const colDesc = RAPIER.ColliderDesc.roundCuboid(1.04, 0.36, 2.04, 0.14)
      .setTranslation(0, 0.28, 0)
      .setDensity(1.4)
      .setRestitution(0.0)
      .setFriction(0.42)
      .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS)
      .setCollisionGroups(
        makeCollisionGroups(
          COLLISION_GROUP.CAR,
          COLLISION_GROUP.ARENA | COLLISION_GROUP.CAR | COLLISION_GROUP.BALL
        )
      );

    this.collider = this.physics.world.createCollider(colDesc, this.body);
  }

  public isFlipping(): boolean {
    return this.flipTimer > 0;
  }

  public rebuildVisuals(customization: CarCustomization): void {
    this.customization = customization;
    this.group.remove(this.visuals.root);
    this.visuals.dispose();
    this.visuals = buildCarVisuals(customization, this.team);
    this.visuals.root.position.y = -0.56;
    this.group.add(this.visuals.root);
  }

  public resetTo(x: number, y: number, z: number, yaw: number, boostAmount = 33): void {
    const q = new THREE.Quaternion().setFromAxisAngle(this.tmpUpWorld, yaw);
    this.body.setTranslation({ x, y, z }, true);
    this.body.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.prevPos.set(x, y, z);
    this.currPos.set(x, y, z);
    this.prevQuat.copy(q);
    this.currQuat.copy(q);
    this.boost = boostAmount;
    this.isGrounded = false;
    this.isBoosting = false;
    this.isSupersonic = false;
    this.coyoteTimer = 0;
    this.jumpHoldTimer = 0;
    this.hasDoubleJump = false;
    this.doubleJumpWindow = 0;
    this.flipTimer = 0;
    this.visualPitch = 0;
    this.visualRoll = 0;
    this.driftBlend = 0;
    this.syncVisuals(0, 1);
  }

  public capturePrevState(): void {
    const t = this.body.translation();
    const r = this.body.rotation();
    this.prevPos.set(t.x, t.y, t.z);
    this.prevQuat.set(r.x, r.y, r.z, r.w);
  }

  public getPosition(out: THREE.Vector3): THREE.Vector3 {
    const t = this.body.translation();
    return out.set(t.x, t.y, t.z);
  }

  public getVelocity(out: THREE.Vector3): THREE.Vector3 {
    const v = this.body.linvel();
    return out.set(v.x, v.y, v.z);
  }

  public getForward(out: THREE.Vector3): THREE.Vector3 {
    const r = this.body.rotation();
    this.tmpQuat.set(r.x, r.y, r.z, r.w);
    return out.set(0, 0, 1).applyQuaternion(this.tmpQuat).normalize();
  }

  public stepPhysics(dt: number, input: CarInput, controlsEnabled: boolean): void {
    const t = this.body.translation();
    const r = this.body.rotation();
    const v = this.body.linvel();
    const av = this.body.angvel();

    this.tmpPos.set(t.x, t.y, t.z);
    this.tmpQuat.set(r.x, r.y, r.z, r.w);
    this.tmpVel.set(v.x, v.y, v.z);
    this.tmpAngVel.set(av.x, av.y, av.z);

    this.tmpForward.set(0, 0, 1).applyQuaternion(this.tmpQuat).normalize();
    this.tmpUp.set(0, 1, 0).applyQuaternion(this.tmpQuat).normalize();
    this.tmpLeft.set(1, 0, 0).applyQuaternion(this.tmpQuat).normalize();

    this.speed = this.tmpVel.length();
    this.forwardSpeed = this.tmpVel.dot(this.tmpForward);

    // 1. 4-Wheel Raycast Suspension with per-wheel point-velocity damping
    this.tmpRayDir.copy(this.tmpUp).negate();
    this.tmpAvgNormal.set(0, 0, 0);
    let hitCount = 0;
    const restLength = 0.85;
    const mass = this.body.mass();

    for (let i = 0; i < 4; i++) {
      const [lx, ly, lz] = this.wheelLocalOrigins[i];
      this.tmpWheelRel.set(lx, ly, lz).applyQuaternion(this.tmpQuat);
      this.tmpRayOrigin.copy(this.tmpPos).add(this.tmpWheelRel);
      const hit = this.physics.castArenaRay(this.tmpRayOrigin, this.tmpRayDir, restLength, this.body);
      if (hit) {
        hitCount++;
        this.tmpHitNormal.set(hit.normal.x, hit.normal.y, hit.normal.z);
        this.tmpAvgNormal.add(this.tmpHitNormal);

        // Compute true wheel contact velocity: v + w x r
        this.tmpWheelVel.crossVectors(this.tmpAngVel, this.tmpWheelRel).add(this.tmpVel);
        const velAlongNormal = this.tmpWheelVel.dot(this.tmpHitNormal);
        const compression = Math.max(0, 1 - hit.timeOfImpact / restLength);

        const springForce = compression * mass * 86 - velAlongNormal * mass * 11.5;
        const clampedForce = Math.max(0, Math.min(springForce, mass * 95));
        const imp = clampedForce * dt * 0.25;
        // Apply 75% at center-of-mass for bump-free climbs and 25% at wheel for natural lean
        this.body.applyImpulse(
          {
            x: this.tmpHitNormal.x * imp * 0.75,
            y: this.tmpHitNormal.y * imp * 0.75,
            z: this.tmpHitNormal.z * imp * 0.75,
          },
          true
        );
        this.body.applyImpulseAtPoint(
          {
            x: this.tmpHitNormal.x * imp * 0.25,
            y: this.tmpHitNormal.y * imp * 0.25,
            z: this.tmpHitNormal.z * imp * 0.25,
          },
          this.tmpRayOrigin,
          true
        );
      }
    }

    this.isGrounded = hitCount >= 2 || (hitCount === 1 && this.tmpUp.y > 0.5);

    if (this.isGrounded) {
      this.coyoteTimer = 0;
      this.hasDoubleJump = true;
      this.doubleJumpWindow = 1.35;
      this.tmpAvgNormal.normalize();
    } else {
      this.coyoteTimer += dt;
      if (this.doubleJumpWindow > 0) {
        this.doubleJumpWindow = Math.max(0, this.doubleJumpWindow - dt);
      }
    }

    if (!controlsEnabled) {
      this.isBoosting = false;
      this.isDrifting = false;
      this.isSupersonic = false;
      this.lastThrottleInput = 0;
      this.lastSteerInput = 0;
      return;
    }

    this.lastThrottleInput = input.throttle;
    this.lastSteerInput = input.steer;

    // 2. Boost Consumption & Thrust
    this.isBoosting = input.boost && (this.unlimitedBoost || this.boost > 0.1);
    if (this.isBoosting) {
      if (!this.unlimitedBoost) {
        this.boost = Math.max(0, this.boost - 33.3 * dt);
      }
      const boostAccel = this.isGrounded ? 54 : 46;
      const maxBoostSpeed = 60;
      if (this.forwardSpeed < maxBoostSpeed || !this.isGrounded) {
        this.body.applyImpulse(
          {
            x: this.tmpForward.x * boostAccel * mass * dt,
            y: this.tmpForward.y * boostAccel * mass * dt,
            z: this.tmpForward.z * boostAccel * mass * dt,
          },
          true
        );
      }
    }

    this.isSupersonic = this.speed >= 48;

    // 3. Ground Driving, Steering & Smooth Powerslide
    this.isDrifting = this.isGrounded && input.drift;
    const driftTarget = this.isDrifting ? 1 : 0;
    this.driftBlend += (driftTarget - this.driftBlend) * (1 - Math.exp(-16 * dt));

    if (this.isGrounded) {
      const maxDriveSpeed = this.isBoosting ? 58 : 37;
      if (Math.abs(input.throttle) > 0.05) {
        const reversing = input.throttle < 0;
        const targetDir = reversing ? -1 : 1;
        const opposing = targetDir * this.forwardSpeed < -1.5;
        const accel = opposing ? 102 : reversing ? 50 : 70;

        if (Math.abs(this.forwardSpeed) < maxDriveSpeed || opposing) {
          this.body.applyImpulse(
            {
              x: this.tmpForward.x * input.throttle * accel * mass * dt,
              y: this.tmpForward.y * input.throttle * accel * mass * dt,
              z: this.tmpForward.z * input.throttle * accel * mass * dt,
            },
            true
          );
        }
      } else {
        this.body.applyImpulse(
          {
            x: -this.tmpForward.x * this.forwardSpeed * 1.45 * mass * dt,
            y: -this.tmpForward.y * this.forwardSpeed * 1.45 * mass * dt,
            z: -this.tmpForward.z * this.forwardSpeed * 1.45 * mass * dt,
          },
          true
        );
      }

      // Smooth lateral tire grip (powerslide blends cleanly between 18.5 and 3.8)
      const lateralSpeed = this.tmpVel.dot(this.tmpLeft);
      const grip = THREE.MathUtils.lerp(18.5, 3.8, this.driftBlend);
      const latImpulse = -lateralSpeed * Math.min(1, grip * dt) * mass;
      this.body.applyImpulse(
        {
          x: this.tmpLeft.x * latImpulse,
          y: this.tmpLeft.y * latImpulse,
          z: this.tmpLeft.z * latImpulse,
        },
        true
      );

      // Speed-dependent steering around car Up (responsive at dribbling speeds)
      const speedFactor = Math.min(1, Math.abs(this.forwardSpeed) / 6.5);
      const highSpeedDamp = 1.0 - Math.min(0.42, (this.speed / 58) * 0.42);
      const steerDir = this.forwardSpeed >= -1.0 ? 1 : -1;
      const driftTurnBonus = THREE.MathUtils.lerp(1.0, 1.48, this.driftBlend);
      const targetYawRate =
        input.steer * steerDir * speedFactor * highSpeedDamp * driftTurnBonus * 3.95;

      const currentYawLocal = this.tmpAngVel.dot(this.tmpUp);
      const yawBlend = 1 - Math.exp(-20 * dt);
      const yawDelta = (targetYawRate - currentYawLocal) * yawBlend;
      this.body.setAngvel(
        {
          x: av.x + this.tmpUp.x * yawDelta,
          y: av.y + this.tmpUp.y * yawDelta,
          z: av.z + this.tmpUp.z * yawDelta,
        },
        true
      );

      // Smooth surface alignment & wall traction
      if (this.tmpAvgNormal.lengthSq() > 0.5) {
        this.tmpAlignAxis.crossVectors(this.tmpUp, this.tmpAvgNormal);
        if (this.tmpAlignAxis.lengthSq() > 0.0001) {
          this.body.applyTorqueImpulse(
            {
              x: this.tmpAlignAxis.x * mass * 32 * dt,
              y: this.tmpAlignAxis.y * mass * 32 * dt,
              z: this.tmpAlignAxis.z * mass * 32 * dt,
            },
            true
          );
        }
        // Wall adhesion downforce when riding curved ramps & vertical walls
        if (this.tmpAvgNormal.y < 0.92 && this.speed > 11) {
          const wallSticky = Math.min(34, 16 + this.speed * 0.45);
          this.body.applyImpulse(
            {
              x: -this.tmpAvgNormal.x * mass * wallSticky * dt,
              y: -this.tmpAvgNormal.y * mass * wallSticky * dt,
              z: -this.tmpAvgNormal.z * mass * wallSticky * dt,
            },
            true
          );
        }
      }
    }

    // 4. Jump, Double Jump, Dodge Flip & Auto-Righting
    if (input.jumpJustPressed) {
      if (!this.isGrounded && this.tmpUp.y < 0.25 && this.tmpPos.y < 1.8 && this.speed < 8) {
        this.body.applyImpulse({ x: 0, y: 11.5 * mass, z: 0 }, true);
        this.body.applyTorqueImpulse(
          { x: this.tmpForward.x * 16 * mass, y: 0, z: this.tmpForward.z * 16 * mass },
          true
        );
      } else if (this.isGrounded || this.coyoteTimer < 0.14) {
        const jumpNormal = this.tmpUp.y > 0.35 ? this.tmpUp : this.tmpUpWorld;
        this.body.applyImpulse(
          {
            x: jumpNormal.x * 12.4 * mass,
            y: jumpNormal.y * 12.4 * mass,
            z: jumpNormal.z * 12.4 * mass,
          },
          true
        );
        this.jumpHoldTimer = 0.2;
        this.coyoteTimer = 1.0;
        this.isGrounded = false;
        if (this.isPlayer) this.audio.playJump(false);
      } else if (this.hasDoubleJump && this.doubleJumpWindow > 0) {
        this.hasDoubleJump = false;
        const dirMag = Math.hypot(input.throttle, input.steer);

        if (dirMag > 0.25) {
          // Cancel downward velocity cleanly on dodge flip
          if (v.y < 0) {
            this.body.setLinvel({ x: v.x, y: v.y * 0.12, z: v.z }, true);
          }

          this.tmpFlatFwd.set(this.tmpForward.x, 0, this.tmpForward.z);
          if (this.tmpFlatFwd.lengthSq() < 0.05) this.tmpFlatFwd.set(0, 0, 1);
          this.tmpFlatFwd.normalize();
          this.tmpFlatLeft.set(this.tmpFlatFwd.z, 0, -this.tmpFlatFwd.x);

          this.tmpDodgeDir
            .set(0, 0, 0)
            .addScaledVector(this.tmpFlatFwd, input.throttle)
            .addScaledVector(this.tmpFlatLeft, input.steer)
            .normalize();

          this.body.applyImpulse(
            {
              x: this.tmpDodgeDir.x * 19.2 * mass,
              y: 4.0 * mass,
              z: this.tmpDodgeDir.z * 19.2 * mass,
            },
            true
          );

          this.flipTimer = 0.38;
          this.flipTorqueLocal.set(input.throttle * 15.2, 0, -input.steer * 16.0);
          if (this.isPlayer) this.audio.playJump(true);
        } else {
          this.body.applyImpulse({ x: 0, y: 12.4 * mass, z: 0 }, true);
          if (this.isPlayer) this.audio.playJump(true);
        }
      }
    }

    if (this.jumpHoldTimer > 0 && input.jump) {
      this.jumpHoldTimer -= dt;
      this.body.applyImpulse(
        {
          x: this.tmpUp.x * 23 * mass * dt,
          y: this.tmpUp.y * 23 * mass * dt,
          z: this.tmpUp.z * 23 * mass * dt,
        },
        true
      );
    } else {
      this.jumpHoldTimer = 0;
    }

    // 5. Air Control & Dodge Flip Spin
    if (!this.isGrounded) {
      if (this.flipTimer > 0) {
        this.flipTimer -= dt;
        this.tmpWorldSpin.copy(this.flipTorqueLocal).applyQuaternion(this.tmpQuat);
        this.body.setAngvel(
          { x: this.tmpWorldSpin.x, y: this.tmpWorldSpin.y, z: this.tmpWorldSpin.z },
          true
        );
      } else {
        const pitchRate = input.pitch * 4.5;
        const yawRate = input.yaw * 4.3;
        const rollRate = input.roll * 5.0;

        this.tmpWorldSpin.set(pitchRate, yawRate, rollRate).applyQuaternion(this.tmpQuat);
        const blend = 1 - Math.exp(-11 * dt);
        this.body.setAngvel(
          {
            x: THREE.MathUtils.lerp(av.x, this.tmpWorldSpin.x, blend),
            y: THREE.MathUtils.lerp(av.y, this.tmpWorldSpin.y, blend),
            z: THREE.MathUtils.lerp(av.z, this.tmpWorldSpin.z, blend),
          },
          true
        );
      }
    }

    // 6. Visual Particles (Exhaust, Drift Sparks, Supersonic)
    if (this.isBoosting) {
      this.tmpExhaustPos.set(0, -0.05, -2.55).applyQuaternion(this.tmpQuat).add(this.tmpPos);
      this.particles.emitBoostExhaust(
        this.tmpExhaustPos.x,
        this.tmpExhaustPos.y,
        this.tmpExhaustPos.z,
        this.tmpVel.x - this.tmpForward.x * 16,
        this.tmpVel.y - this.tmpForward.y * 16,
        this.tmpVel.z - this.tmpForward.z * 16,
        this.customization.boostTrail
      );
    }

    if (this.isDrifting && this.speed > 13 && Math.random() < 0.5) {
      this.particles.emitDriftSparks(
        this.tmpPos.x,
        this.tmpPos.y - 0.35,
        this.tmpPos.z,
        this.tmpVel.x * 0.2,
        this.tmpVel.z * 0.2
      );
    }

    if (this.isSupersonic && Math.random() < 0.55) {
      this.particles.emitSupersonicTrail(this.tmpPos.x, this.tmpPos.y, this.tmpPos.z);
    }

    const targetSteerVis = input.steer * 0.42;
    this.visualSteerAngle = THREE.MathUtils.lerp(
      this.visualSteerAngle,
      targetSteerVis,
      1 - Math.exp(-16 * dt)
    );
  }

  public syncVisuals(dt: number, alpha = 1): void {
    const t = this.body.translation();
    const r = this.body.rotation();
    this.currPos.set(t.x, t.y, t.z);
    this.currQuat.set(r.x, r.y, r.z, r.w);

    const a = THREE.MathUtils.clamp(alpha, 0, 1);
    this.group.position.lerpVectors(this.prevPos, this.currPos, a);
    this.group.quaternion.slerpQuaternions(this.prevQuat, this.currQuat, a);

    // Subtle visual suspension body pitch/roll for weighty arcade feel
    const targetPitch = this.isGrounded
      ? -(this.lastThrottleInput * 0.045 + (this.isBoosting ? 0.035 : 0))
      : 0;
    const targetRoll = this.isGrounded
      ? -this.lastSteerInput * Math.min(1, this.speed / 25) * (this.isDrifting ? 0.11 : 0.065)
      : 0;
    const bodyLerp = 1 - Math.exp(-12 * dt);
    this.visualPitch = THREE.MathUtils.lerp(this.visualPitch, targetPitch, bodyLerp);
    this.visualRoll = THREE.MathUtils.lerp(this.visualRoll, targetRoll, bodyLerp);
    this.visuals.chassisGroup.rotation.x = this.visualPitch;
    this.visuals.chassisGroup.rotation.z = this.visualRoll;

    // Spin wheels proportionally to forward speed
    this.wheelSpinAngle += (this.forwardSpeed / 0.56) * dt;
    for (const w of this.visuals.wheels) {
      w.rotation.x = this.wheelSpinAngle;
    }
    for (const pivot of this.visuals.frontWheelSteerPivots) {
      pivot.rotation.y = this.visualSteerAngle;
    }

    // Pulse thruster glow & flame cones when boosting
    const flamePulse = 0.5 + 0.5 * Math.sin(this.wheelSpinAngle * 1.7);
    const glowScale = this.isBoosting ? 1.65 + flamePulse * 0.35 : 0.72;
    for (const g of this.visuals.thrusterGlows) {
      g.scale.setScalar(glowScale);
    }
    for (let i = 0; i < this.visuals.thrusterFlames.length; i++) {
      const f = this.visuals.thrusterFlames[i];
      const core = i % 2 === 1;
      f.visible = this.isBoosting;
      if (this.isBoosting) {
        const length = 0.85 + flamePulse * 0.65;
        const width = core ? 0.62 : 1;
        f.scale.set(width, width, length * (core ? 0.82 : 1));
      }
    }
  }

  public dispose(scene: THREE.Scene): void {
    scene.remove(this.group);
    this.visuals.dispose();
    if (this.body) {
      this.physics.world.removeRigidBody(this.body);
    }
  }
}
