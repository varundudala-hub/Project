import * as THREE from 'three';
import { AIDifficulty, CarInput } from '../types/game';
import { CarController } from '../entities/CarController';
import { BallController } from '../entities/BallController';
import { BoostManager } from './BoostManager';
import { ARENA_DIMS } from '../arena/Arena';

interface DifficultyProfile {
  maxThrottle: number;
  boostThreshold: number;
  predictionSec: number;
  jumpChance: number;
  reactionSmoothing: number;
  accuracyError: number;
}

const PROFILES: Record<AIDifficulty, DifficultyProfile> = {
  easy: {
    maxThrottle: 0.72,
    boostThreshold: 0.92,
    predictionSec: 0.12,
    jumpChance: 0.12,
    reactionSmoothing: 0.65,
    accuracyError: 3.4,
  },
  medium: {
    maxThrottle: 0.92,
    boostThreshold: 0.55,
    predictionSec: 0.35,
    jumpChance: 0.45,
    reactionSmoothing: 0.85,
    accuracyError: 1.4,
  },
  hard: {
    maxThrottle: 1.0,
    boostThreshold: 0.25,
    predictionSec: 0.58,
    jumpChance: 0.82,
    reactionSmoothing: 1.0,
    accuracyError: 0.35,
  },
};

export class AIController {
  private stuckTimer = 0;
  private reverseTimer = 0;
  private jumpCooldown = 0;
  private doubleJumpQueued = false;
  private doubleJumpDelay = 0;
  private smoothedSteer = 0;

  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpVel = new THREE.Vector3();
  private readonly tmpFwd = new THREE.Vector3();
  private readonly tmpBallPos = new THREE.Vector3();
  private readonly tmpBallVel = new THREE.Vector3();
  private readonly tmpOtherPos = new THREE.Vector3();
  private readonly tmpTarget = new THREE.Vector3();

  constructor(
    public readonly car: CarController,
    private difficulty: AIDifficulty,
    private boostManager: BoostManager
  ) {}

  public setDifficulty(diff: AIDifficulty): void {
    this.difficulty = diff;
  }

  public computeInput(
    dt: number,
    ball: BallController,
    allCars: CarController[]
  ): CarInput {
    const profile = PROFILES[this.difficulty];
    const halfL = ARENA_DIMS.length / 2;
    const halfW = ARENA_DIMS.width / 2;

    this.car.getPosition(this.tmpPos);
    this.car.getVelocity(this.tmpVel);
    this.car.getForward(this.tmpFwd);
    ball.getPosition(this.tmpBallPos);
    ball.getVelocity(this.tmpBallVel);

    if (this.jumpCooldown > 0) this.jumpCooldown -= dt;

    // Handle queued flip/dodge into ball
    let jumpJustPressed = false;
    let jumpHeld = false;
    if (this.doubleJumpQueued) {
      this.doubleJumpDelay -= dt;
      if (this.doubleJumpDelay <= 0) {
        this.doubleJumpQueued = false;
        jumpJustPressed = true;
      }
    }

    // Detect if stuck against wall/post and reverse briefly
    if (this.car.speed < 2.5 && this.car.isGrounded) {
      this.stuckTimer += dt;
      if (this.stuckTimer > 1.2) {
        this.reverseTimer = 0.65;
        this.stuckTimer = 0;
      }
    } else {
      this.stuckTimer = 0;
    }

    if (this.reverseTimer > 0) {
      this.reverseTimer -= dt;
      return {
        throttle: -0.9,
        steer: 0.7,
        jump: false,
        jumpJustPressed: this.tmpPos.y < 1.2 && Math.random() < 0.05,
        boost: false,
        drift: false,
        pitch: 0,
        yaw: 0,
        roll: 0,
      };
    }

    // Team orientation: Blue defends -Z, attacks +Z; Orange defends +Z, attacks -Z
    const attackDirZ = this.car.team === 'blue' ? 1 : -1;
    const ownGoalZ = -attackDirZ * (halfL - 3);
    const enemyGoalZ = attackDirZ * (halfL + 2);

    // Predict future ball position
    const distToBall = this.tmpPos.distanceTo(this.tmpBallPos);
    const lead = Math.min(profile.predictionSec, distToBall / 45);
    const predBall = new THREE.Vector3(
      THREE.MathUtils.clamp(this.tmpBallPos.x + this.tmpBallVel.x * lead, -halfW + 3, halfW - 3),
      Math.max(ball.radius, this.tmpBallPos.y + this.tmpBallVel.y * lead * 0.5),
      THREE.MathUtils.clamp(this.tmpBallPos.z + this.tmpBallVel.z * lead, -halfL + 2, halfL - 2)
    );

    // Determine teammate coordination role (Attacker vs Defender)
    const teammates = allCars.filter((c) => c.team === this.car.team && c.id !== this.car.id);
    let isPrimaryAttacker = true;
    if (teammates.length > 0) {
      // Score how well-positioned this car is vs teammate (distance + wrong-side penalty)
      const myOnAttackSide = (this.tmpPos.z - predBall.z) * attackDirZ < 4;
      const myScore = distToBall + (myOnAttackSide ? 0 : 28);

      for (const mate of teammates) {
        mate.getPosition(this.tmpOtherPos);
        const mateDist = this.tmpOtherPos.distanceTo(predBall);
        const mateOnAttackSide = (this.tmpOtherPos.z - predBall.z) * attackDirZ < 4;
        const mateScore = mateDist + (mateOnAttackSide ? 0 : 28);
        if (mateScore + 3.0 < myScore) {
          isPrimaryAttacker = false;
        }
      }
    }

    // Decide tactical target point
    let wantBoost = false;
    const ballDangerouslyCloseToOwnGoal = (predBall.z - ownGoalZ) * attackDirZ < 28;
    const isKickoff =
      Math.abs(this.tmpBallPos.x) < 1.5 &&
      Math.abs(this.tmpBallPos.z) < 1.5 &&
      this.tmpBallVel.lengthSq() < 1.0;

    if (isKickoff && isPrimaryAttacker) {
      // Charge kickoff straight through the ball!
      this.tmpTarget.set(0, 0, 0);
      wantBoost = this.difficulty !== 'easy';
    } else if (!isPrimaryAttacker && !ballDangerouslyCloseToOwnGoal) {
      // Rotate & defend shadow position, or grab boost if low and safe
      if (this.car.boost < 25 && this.difficulty !== 'easy') {
        const pad = this.boostManager.getNearestActivePad(this.tmpPos, false);
        if (pad && (pad.z - ownGoalZ) * attackDirZ < 55) {
          this.tmpTarget.set(pad.x, 0, pad.z);
        } else {
          this.tmpTarget.set(
            THREE.MathUtils.clamp(predBall.x * 0.45, -14, 14),
            0,
            THREE.MathUtils.lerp(ownGoalZ, predBall.z, 0.35)
          );
        }
      } else {
        this.tmpTarget.set(
          THREE.MathUtils.clamp(predBall.x * 0.5, -16, 16),
          0,
          THREE.MathUtils.lerp(ownGoalZ, predBall.z, 0.38)
        );
      }
    } else {
      // Primary Attacker / Defender clear
      const ballToGoal = new THREE.Vector3(0 - predBall.x, 0, enemyGoalZ - predBall.z).normalize();
      const onWrongSide = (this.tmpPos.z - predBall.z) * attackDirZ > 3.5;

      if (onWrongSide) {
        // Arc around the ball back toward own goal side to avoid own-goaling!
        const sideOffset = this.tmpPos.x >= predBall.x ? 10 : -10;
        this.tmpTarget.set(
          THREE.MathUtils.clamp(predBall.x + sideOffset, -halfW + 4, halfW - 4),
          0,
          THREE.MathUtils.clamp(predBall.z - attackDirZ * 12, -halfL + 4, halfL - 4)
        );
        wantBoost = distToBall > 22 && Math.random() > profile.boostThreshold;
      } else {
        // Line up shot behind the ball along ball->enemyGoal vector
        const approachOffset = Math.min(8.5, Math.max(1.5, (distToBall - 6) * 0.35));
        this.tmpTarget.set(
          predBall.x - ballToGoal.x * approachOffset + (Math.sin(this.car.id.length) * profile.accuracyError * 0.5),
          0,
          predBall.z - ballToGoal.z * approachOffset
        );
        wantBoost = distToBall > 16 && this.car.boost > 10 && Math.random() > profile.boostThreshold;
      }
    }

    // Car-to-car collision avoidance steering
    const toTarget = new THREE.Vector3().subVectors(this.tmpTarget, this.tmpPos);
    toTarget.y = 0;
    const targetDist = toTarget.length();
    if (targetDist > 0.1) toTarget.divideScalar(targetDist);

    for (const other of allCars) {
      if (other.id === this.car.id) continue;
      other.getPosition(this.tmpOtherPos);
      const diff = new THREE.Vector3().subVectors(this.tmpPos, this.tmpOtherPos);
      diff.y = 0;
      const d = diff.length();
      if (d > 0.1 && d < 6.2) {
        diff.divideScalar(d);
        toTarget.addScaledVector(diff, (6.2 - d) * 0.28);
      }
    }
    toTarget.normalize();

    // Compute steering angle relative to car's forward (+Z) and left (+X)
    const flatFwd = new THREE.Vector3(this.tmpFwd.x, 0, this.tmpFwd.z).normalize();
    if (flatFwd.lengthSq() < 0.05) flatFwd.set(0, 0, attackDirZ);
    const flatLeft = new THREE.Vector3(flatFwd.z, 0, -flatFwd.x);

    const forwardDot = flatFwd.dot(toTarget);
    const leftDot = flatLeft.dot(toTarget);
    const rawSteer = THREE.MathUtils.clamp(leftDot * 1.9, -1, 1);

    this.smoothedSteer = THREE.MathUtils.lerp(
      this.smoothedSteer,
      rawSteer,
      Math.min(1, 12 * profile.reactionSmoothing * dt)
    );

    const sharpTurn = forwardDot < 0.25 && targetDist > 6;
    const shouldDrift = sharpTurn && this.car.speed > 16 && this.difficulty !== 'easy';

    let throttle = profile.maxThrottle;
    if (!isPrimaryAttacker && targetDist < 5.5) {
      // Wait patiently in defensive shadow
      throttle = 0;
      wantBoost = false;
    } else if (forwardDot < -0.55 && targetDist < 11) {
      throttle = -0.8;
    }

    // Strategic shot jump / flip when close to ball & aligned!
    if (
      this.car.isGrounded &&
      this.jumpCooldown <= 0 &&
      distToBall < 7.2 &&
      forwardDot > 0.85 &&
      (this.tmpBallPos.z - this.tmpPos.z) * attackDirZ > 0 &&
      this.tmpBallPos.y < 6.2 &&
      Math.random() < profile.jumpChance * dt * 8
    ) {
      jumpJustPressed = true;
      jumpHeld = true;
      this.jumpCooldown = 1.6;
      if (this.difficulty !== 'easy' && distToBall < 6.2) {
        this.doubleJumpQueued = true;
        this.doubleJumpDelay = 0.14;
      }
    }

    // Air recovery (try to stay upright)
    let pitch = 0;
    let yaw = 0;
    let roll = 0;
    if (!this.car.isGrounded) {
      yaw = this.smoothedSteer * 0.7;
      pitch = this.tmpFwd.y > 0.2 ? -0.4 : this.tmpFwd.y < -0.3 ? 0.4 : 0;
      roll = 0;
    }

    return {
      throttle,
      steer: this.smoothedSteer,
      jump: jumpHeld,
      jumpJustPressed,
      boost: wantBoost && forwardDot > 0.65,
      drift: shouldDrift,
      pitch,
      yaw,
      roll,
    };
  }
}
