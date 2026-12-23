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

  private customization: CarCustomization;
  private wheelSpinAngle = 0;
  private visualSteerAngle = 0;

  // Reusable math scratch objects (zero per-frame allocations)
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
    this.customization = customization;

    this.visuals = buildCarVisuals(customization, team);
    // Align tire bottom (y = -0.12 in CarMeshFactory) with physics body bottom (body center y = 0.68)
    this.visuals.root.position.y = -0.56;
    this.group.add(this.visuals.root);
    scene.add(this.group);

    this.createPhysicsBody(0, 0.75, 0, 0);
  }

  private createPhysicsBody(x: number, y: number, z: number, yaw: number): void {
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(x, y, z)
      .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
      .setLinearDamping(0.06)
      .setAngularDamping(1.8)
      .setCcdEnabled(true);

    this.body = this.physics.world.createRigidBody(bodyDesc);

    const colDesc = RAPIER.ColliderDesc.cuboid(1.12, 0.48, 2.2)
      .setTranslation(0, 0.14, 0)
      .setDensity(1.4)
      .setRestitution(0.25)
      .setFriction(0.15)
      .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS)
      .setCollisionGroups(
        makeCollisionGroups(
          COLLISION_GROUP.CAR,
          COLLISION_GROUP.ARENA | COLLISION_GROUP.CAR | COLLISION_GROUP.BALL
        )
      );

    this.collider = this.physics.world.createCollider(colDesc, this.body);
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
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    this.body.setTranslation({ x, y, z }, true);
    this.body.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.boost = boostAmount;
    this.isGrounded = false;
    this.isBoosting = false;
    this.isSupersonic = false;
    this.coyoteTimer = 0;
    this.jumpHoldTimer = 0;
    this.hasDoubleJump = false;
    this.doubleJumpWindow = 0;
    this.flipTimer = 0;
    this.syncVisuals(0);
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

    // 1. 4-Wheel Raycast Suspension
    this.tmpRayDir.copy(this.tmpUp).negate();
    this.tmpAvgNormal.set(0, 0, 0);
    let hitCount = 0;
    const restLength = 0.78;
    const mass = this.body.mass();

    for (let i = 0; i < 4; i++) {
      const [lx, ly, lz] = this.wheelLocalOrigins[i];
      this.tmpRayOrigin.set(lx, ly, lz).applyQuaternion(this.tmpQuat).add(this.tmpPos);
      const hit = this.physics.castArenaRay(this.tmpRayOrigin, this.tmpRayDir, restLength, this.body);
      if (hit) {
        hitCount++;
        this.tmpAvgNormal.add(hit.normal as THREE.Vector3);
        const compression = Math.max(0, 1 - hit.timeOfImpact / restLength);
        const velAlongRay = this.tmpVel.dot(this.tmpUp);
        const springForce = compression * mass * 68 - velAlongRay * mass * 6.5;
        const clampedForce = Math.max(0, Math.min(springForce, mass * 90));
        this.body.applyImpulseAtPoint(
          {
            x: hit.normal.x * clampedForce * dt * 0.25,
            y: hit.normal.y * clampedForce * dt * 0.25,
            z: hit.normal.z * clampedForce * dt * 0.25,
          },
          this.tmpRayOrigin,
          true
        );
      }
    }

    const wallContact =
      hitCount === 1 &&
      this.tmpAvgNormal.y < this.tmpAvgNormal.length() * 0.85;
    this.isGrounded =
      hitCount >= 2 || (hitCount === 1 && this.tmpUp.y > 0.5) || wallContact;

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
      return;
    }

    // 2. Boost Consumption & Thrust
    this.isBoosting = input.boost && (this.unlimitedBoost || this.boost > 0.1);
    if (this.isBoosting) {
      if (!this.unlimitedBoost) {
        this.boost = Math.max(0, this.boost - 33.3 * dt);
      }
      const boostAccel = this.isGrounded ? 52 : 44;
      const maxBoostSpeed = 58;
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

    // 3. Ground Driving, Steering & Powerslide
    this.isDrifting = this.isGrounded && input.drift;

    if (this.isGrounded) {
      const maxDriveSpeed = this.isBoosting ? 58 : 39;
      if (Math.abs(input.throttle) > 0.05) {
        const reversing = input.throttle < 0;
        const targetDir = reversing ? -1 : 1;
        const opposing = targetDir * this.forwardSpeed < -1.5;
        const accel = opposing ? 95 : reversing ? 46 : 62;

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
        // Gentle coasting drag when off throttle
        this.body.applyImpulse(
          {
            x: -this.tmpForward.x * this.forwardSpeed * 1.4 * mass * dt,
            y: -this.tmpForward.y * this.forwardSpeed * 1.4 * mass * dt,
            z: -this.tmpForward.z * this.forwardSpeed * 1.4 * mass * dt,
          },
          true
        );
      }

      // Lateral tire grip (lower during powerslide/drift!)
      const lateralSpeed = this.tmpVel.dot(this.tmpLeft);
      const grip = this.isDrifting ? 4.2 : 17.5;
      const latImpulse = -lateralSpeed * Math.min(1, grip * dt) * mass;
      this.body.applyImpulse(
        {
          x: this.tmpLeft.x * latImpulse,
          y: this.tmpLeft.y * latImpulse,
          z: this.tmpLeft.z * latImpulse,
        },
        true
      );

      // Speed-dependent steering around surface normal / car up
      const speedFactor = Math.min(1, Math.abs(this.forwardSpeed) / 9.0);
      const highSpeedDamp = 1.0 - Math.min(0.42, (this.speed / 60) * 0.42);
      const steerDir = this.forwardSpeed >= -1.0 ? 1 : -1;
      const driftTurnBonus = this.isDrifting ? 1.45 : 1.0;
      const targetYawRate =
        input.steer * steerDir * speedFactor * highSpeedDamp * driftTurnBonus * 3.45;

      // Blend angular velocity around car local Up so wall steering works seamlessly
      const currentYawLocal = this.tmpAngVel.dot(this.tmpUp);
      const yawDelta = (targetYawRate - currentYawLocal) * Math.min(1, 18 * dt);
      this.body.setAngvel(
        {
          x: av.x + this.tmpUp.x * yawDelta,
          y: av.y + this.tmpUp.y * yawDelta,
          z: av.z + this.tmpUp.z * yawDelta,
        },
        true
      );

      // Keep car aligned to surface normal when driving up walls/ramps
      if (this.tmpAvgNormal.lengthSq() > 0.5) {
        const alignAxis = new THREE.Vector3().crossVectors(this.tmpUp, this.tmpAvgNormal);
        const angleErr = alignAxis.length();
        if (angleErr > 0.01) {
          this.body.applyTorqueImpulse(
            {
              x: alignAxis.x * mass * 28 * dt,
              y: alignAxis.y * mass * 28 * dt,
              z: alignAxis.z * mass * 28 * dt,
            },
            true
          );
        }
        // Keep the car pressed to steep surfaces so the suspension can maintain contact.
        if (this.tmpAvgNormal.y < 0.9) {
          const adhesion = this.speed > 14 ? 52 : 60;
          this.body.applyImpulse(
            {
              x: -this.tmpAvgNormal.x * mass * adhesion * dt,
              y: -this.tmpAvgNormal.y * mass * adhesion * dt,
              z: -this.tmpAvgNormal.z * mass * adhesion * dt,
            },
            true
          );
        }
      }
    }

    // 4. Jump, Double Jump, Dodge Flip & Auto-Righting
    if (input.jumpJustPressed) {
      // Auto-right if upside down on floor
      if (!this.isGrounded && this.tmpUp.y < 0.25 && this.tmpPos.y < 1.8 && this.speed < 8) {
        this.body.applyImpulse({ x: 0, y: 11 * mass, z: 0 }, true);
        this.body.applyTorqueImpulse(
          { x: this.tmpForward.x * 16 * mass, y: 0, z: this.tmpForward.z * 16 * mass },
          true
        );
      } else if (this.isGrounded || this.coyoteTimer < 0.14) {
        // First jump
        const jumpNormal =
          this.tmpAvgNormal.lengthSq() > 0.5
            ? this.tmpAvgNormal
            : new THREE.Vector3(0, 1, 0);
        this.body.applyImpulse(
          {
            x: jumpNormal.x * 12.2 * mass,
            y: jumpNormal.y * 12.2 * mass,
            z: jumpNormal.z * 12.2 * mass,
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
          // Dodge Flip!
          // Cancel downward momentum for crisp mid-air dodge
          if (v.y < 0) {
            this.body.setLinvel({ x: v.x, y: v.y * 0.25, z: v.z }, true);
          }

          // Compute world XZ dodge direction based on car forward/left
          const flatFwd = new THREE.Vector3(this.tmpForward.x, 0, this.tmpForward.z).normalize();
          if (flatFwd.lengthSq() < 0.1) flatFwd.set(0, 0, 1);
          const flatLeft = new THREE.Vector3(flatFwd.z, 0, -flatFwd.x); //Wait: +Y x +Z = +X -> (0,1,0) x (fx,0,fz) = (fz, 0, -fx)!
          const dodgeDir = new THREE.Vector3()
            .addScaledVector(flatFwd, input.throttle)
            .addScaledVector(flatLeft, input.steer)
            .normalize();

          this.body.applyImpulse(
            {
              x: dodgeDir.x * 18.5 * mass,
              y: 3.5 * mass,
              z: dodgeDir.z * 18.5 * mass,
            },
            true
          );

          // Local flip spin (forward throttle -> pitch forward around +X; left steer -> roll around -Z)
          this.flipTimer = 0.42;
          this.flipTorqueLocal.set(input.throttle * 13.5, 0, -input.steer * 14.5);
          if (this.isPlayer) this.audio.playJump(true);
        } else {
          // Neutral Double Jump
          this.body.applyImpulse({ x: 0, y: 12.2 * mass, z: 0 }, true);
          if (this.isPlayer) this.audio.playJump(true);
        }
      }
    }

    // Variable jump height while holding SPACE briefly
    if (this.jumpHoldTimer > 0 && input.jump) {
      this.jumpHoldTimer -= dt;
      this.body.applyImpulse(
        {
          x: this.tmpUp.x * 22 * mass * dt,
          y: this.tmpUp.y * 22 * mass * dt,
          z: this.tmpUp.z * 22 * mass * dt,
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
        const worldSpin = this.flipTorqueLocal.clone().applyQuaternion(this.tmpQuat);
        this.body.setAngvel({ x: worldSpin.x, y: worldSpin.y, z: worldSpin.z }, true);
      } else {
        // Manual air pitch, yaw, roll
        const pitchRate = input.pitch * 4.4;
        const yawRate = input.yaw * 4.2;
        const rollRate = input.roll * 4.8;

        const targetLocalAng = new THREE.Vector3(pitchRate, yawRate, rollRate).applyQuaternion(
          this.tmpQuat
        );
        const blend = Math.min(1, 10 * dt);
        this.body.setAngvel(
          {
            x: THREE.MathUtils.lerp(av.x, targetLocalAng.x, blend),
            y: THREE.MathUtils.lerp(av.y, targetLocalAng.y, blend),
            z: THREE.MathUtils.lerp(av.z, targetLocalAng.z, blend),
          },
          true
        );
      }
    }

    // 6. Visual Particles (Exhaust, Drift Sparks, Supersonic)
    if (this.isBoosting) {
      this.tmpExhaustPos.set(0, -0.05, -2.5).applyQuaternion(this.tmpQuat).add(this.tmpPos);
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

    if (this.isDrifting && this.speed > 14 && Math.random() < 0.45) {
      this.particles.emitDriftSparks(
        this.tmpPos.x,
        this.tmpPos.y - 0.35,
        this.tmpPos.z,
        this.tmpVel.x * 0.2,
        this.tmpVel.z * 0.2
      );
    }

    if (this.isSupersonic && Math.random() < 0.5) {
      this.particles.emitSupersonicTrail(this.tmpPos.x, this.tmpPos.y, this.tmpPos.z);
    }

    // Animate visual steer angle for wheel mesh
    const targetSteerVis = input.steer * 0.42;
    this.visualSteerAngle = THREE.MathUtils.lerp(this.visualSteerAngle, targetSteerVis, Math.min(1, 15 * dt));
  }

  public syncVisuals(dt: number): void {
    const t = this.body.translation();
    const r = this.body.rotation();
    this.group.position.set(t.x, t.y, t.z);
    this.group.quaternion.set(r.x, r.y, r.z, r.w);

    // Spin wheels proportionally to forward speed
    this.wheelSpinAngle += (this.forwardSpeed / 0.56) * dt;
    for (const w of this.visuals.wheels) {
      w.rotation.x = this.wheelSpinAngle;
    }
    for (const pivot of this.visuals.frontWheelSteerPivots) {
      pivot.rotation.y = this.visualSteerAngle;
    }

    // Pulse thruster glow when boosting
    const glowScale = this.isBoosting ? 1.55 + Math.random() * 0.35 : 0.75;
    for (const g of this.visuals.thrusterGlows) {
      g.scale.setScalar(glowScale);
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
