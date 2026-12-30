import RAPIER from '@dimforge/rapier3d-compat';

export const COLLISION_GROUP = {
  ARENA: 0x0001,
  CAR: 0x0002,
  BALL: 0x0004,
  SENSOR: 0x0008,
} as const;

export function makeCollisionGroups(membership: number, filter: number): number {
  return ((membership & 0xffff) << 16) | (filter & 0xffff);
}

export type CollisionHandler = (handle1: number, handle2: number, started: boolean) => void;

export class PhysicsManager {
  public world!: RAPIER.World;
  public eventQueue!: RAPIER.EventQueue;
  private initialized = false;
  private accumulator = 0;
  public readonly fixedDt = 1 / 120;
  private readonly maxSubSteps = 6;
  private collisionListeners: Set<CollisionHandler> = new Set();

  public async init(): Promise<void> {
    if (this.initialized) return;
    await RAPIER.init();
    this.initialized = true;
    this.resetWorld();
  }

  public resetWorld(): void {
    if (this.world) {
      this.world.free();
    }
    if (this.eventQueue) {
      this.eventQueue.free();
    }
    // Slightly higher gravity than Earth (-9.81) makes aerial arcs snappy and fun,
    // Rocket League uses roughly -6.5 to -18 depending on scale; our cars/ball are ~1.8x RL scale
    this.world = new RAPIER.World({ x: 0, y: -22.0, z: 0 });
    this.world.integrationParameters.dt = this.fixedDt;
    this.world.integrationParameters.numSolverIterations = 8;
    this.world.integrationParameters.numAdditionalFrictionIterations = 4;
    this.eventQueue = new RAPIER.EventQueue(true);
    this.accumulator = 0;
  }

  public onCollision(listener: CollisionHandler): () => void {
    this.collisionListeners.add(listener);
    return () => this.collisionListeners.delete(listener);
  }

  public getAlpha(): number {
    return this.accumulator / this.fixedDt;
  }

  public step(
    frameDt: number,
    onSubStep: (dt: number) => void,
    onBeforeStep?: () => void
  ): void {
    const clampedDt = Math.min(frameDt, 0.05);
    this.accumulator += clampedDt;
    let steps = 0;

    while (this.accumulator >= this.fixedDt && steps < this.maxSubSteps) {
      onBeforeStep?.();
      onSubStep(this.fixedDt);
      this.world.step(this.eventQueue);

      this.eventQueue.drainCollisionEvents((handle1, handle2, started) => {
        for (const listener of this.collisionListeners) {
          listener(handle1, handle2, started);
        }
      });

      this.accumulator -= this.fixedDt;
      steps++;
    }
  }

  public castArenaRay(
    origin: { x: number; y: number; z: number },
    dir: { x: number; y: number; z: number },
    maxDist: number,
    excludeBody?: RAPIER.RigidBody
  ): RAPIER.RayColliderIntersection | null {
    const ray = new RAPIER.Ray(origin, dir);
    const filterGroups = makeCollisionGroups(0xffff, COLLISION_GROUP.ARENA);
    return this.world.castRayAndGetNormal(
      ray,
      maxDist,
      true,
      undefined,
      filterGroups,
      undefined,
      excludeBody
    );
  }

  public dispose(): void {
    this.collisionListeners.clear();
    if (this.eventQueue) {
      this.eventQueue.free();
    }
    if (this.world) {
      this.world.free();
    }
  }
}
