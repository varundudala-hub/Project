import * as THREE from 'three';
import {
  AIDifficulty,
  CarBodyId,
  CarCustomization,
  CarInput,
  GameMode,
  Team,
  TrainingDrill,
} from '../types/game';
import { ARENA_DIMS, Arena } from '../arena/Arena';
import { PhysicsManager } from './PhysicsManager';
import { AudioManager } from './AudioManager';
import { ParticleManager } from './ParticleManager';
import { CarController } from '../entities/CarController';
import { BallController } from '../entities/BallController';
import { BoostManager } from '../gameplay/BoostManager';
import { AIController } from '../gameplay/AIController';
import { CameraController } from '../camera/CameraController';
import { ScoreManager } from '../gameplay/ScoreManager';
import { DEFAULT_CUSTOMIZATION, GarageManager } from '../gameplay/GarageManager';
import { UIManager } from '../ui/UIManager';
import { buildCarVisuals, BuiltCarVisuals } from '../entities/CarMeshFactory';

const TRAINING_DRILLS: TrainingDrill[] = [
  {
    id: 'striker_1',
    title: 'CENTER STRIKER',
    description: 'Boost straight through the rolling ball and smash it top-shelf!',
    carPos: [0, 0.8, -32],
    carYaw: 0,
    ballPos: [0, 2.7, 4],
    ballVel: [0, 0, 4],
    carBoost: 100,
  },
  {
    id: 'wing_cross',
    title: 'WING CROSS FINISH',
    description: 'Meet the high cross from the right flank and redirect into the net!',
    carPos: [-16, 0.8, -14],
    carYaw: 0.35,
    ballPos: [26, 4.5, 22],
    ballVel: [-16, 9, 4],
    carBoost: 100,
  },
  {
    id: 'bounce_shot',
    title: 'POWER BOUNCE SHOT',
    description: 'Time the half-volley bounce with a forward dodge flip (W + SPACE).',
    carPos: [8, 0.8, -22],
    carYaw: -0.18,
    ballPos: [0, 12, 16],
    ballVel: [0, -2, 0],
    carBoost: 100,
  },
  {
    id: 'low_aerial',
    title: 'AERIAL LAUNCH',
    description: 'Jump, tilt nose back (S), and hold SHIFT to fly into the floating pass!',
    carPos: [0, 0.8, -20],
    carYaw: 0,
    ballPos: [0, 11.5, 28],
    ballVel: [0, 5.5, 0],
    carBoost: 100,
  },
  {
    id: 'tight_angle',
    title: 'CORNER REDIRECT',
    description: 'Approach from the left post and slot the corner pass home!',
    carPos: [-22, 0.8, 12],
    carYaw: 0.72,
    ballPos: [-18, 5, 36],
    ballVel: [11, 5, 3],
    carBoost: 100,
  },
];

export class GameManager {
  private canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private threeCamera: THREE.PerspectiveCamera;

  private physics: PhysicsManager;
  private audio: AudioManager;
  private particles: ParticleManager;
  private arena!: Arena;
  private ball!: BallController;
  private boostManager!: BoostManager;
  private cameraController!: CameraController;
  private scoreManager: ScoreManager;
  private garageManager: GarageManager;
  private ui: UIManager;

  private cars: CarController[] = [];
  private playerCar: CarController | null = null;
  private aiControllers: AIController[] = [];
  private currentMode: GameMode = '1v1';
  private currentDifficulty: AIDifficulty = 'medium';
  private currentDrillIndex = 0;

  // Garage 3D preview
  private garagePreview: BuiltCarVisuals | null = null;
  private garageTeam: Team = 'blue';
  private garagePlatform: THREE.Mesh | null = null;
  private isDraggingGarage = false;
  private lastPointerX = 0;
  private lastPointerY = 0;

  // Input state
  private keys = new Set<string>();
  private jumpQueued = false;

  // Loop & timing
  private rafId = 0;
  private lastTime = 0;
  private elapsedSec = 0;
  private disposed = false;

  // Reusable scratch vectors
  private readonly tmpCarPos = new THREE.Vector3();
  private readonly tmpCarVel = new THREE.Vector3();
  private readonly tmpCarFwd = new THREE.Vector3();
  private readonly tmpBallPos = new THREE.Vector3();
  private readonly tmpBallVel = new THREE.Vector3();

  constructor() {
    const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
    if (!canvas) throw new Error('Missing #game-canvas');
    this.canvas = canvas;

    this.garageManager = new GarageManager();
    this.audio = new AudioManager(this.garageManager.settings);
    this.physics = new PhysicsManager();
    this.scoreManager = new ScoreManager();

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0x091426, 0.0022);

    this.threeCamera = new THREE.PerspectiveCamera(
      this.garageManager.settings.cameraFov,
      window.innerWidth / window.innerHeight,
      0.3,
      500
    );

    this.particles = new ParticleManager(this.scene);
    this.cameraController = new CameraController(this.threeCamera, this.garageManager.settings);

    this.ui = new UIManager(this.garageManager.customization, this.garageManager.settings, {
      onStartMatch: (mode, diff) => this.startMatch(mode, diff),
      onOpenGarage: () => this.openGarage(),
      onCloseGarage: () => this.closeGarage(),
      onGarageTeamToggle: (team) => {
        this.garageTeam = team;
        this.rebuildGaragePreview();
      },
      onCustomizationChange: (custom) => {
        this.garageManager.customization = custom;
        this.garageManager.saveCustomization();
        this.rebuildGaragePreview();
      },
      onSettingsChange: (settings) => {
        this.garageManager.settings = settings;
        this.garageManager.saveSettings();
        this.audio.applySettings(settings);
      },
      onResume: () => this.resumeGame(),
      onRestartMatch: () => this.startMatch(this.currentMode, this.currentDifficulty),
      onReturnToMenu: () => this.returnToMenu(),
      onNextTrainingDrill: () => this.nextTrainingDrill(),
      onResetTrainingDrill: () => this.applyTrainingDrill(this.currentDrillIndex),
      onClickSound: () => {
        this.audio.unlock();
        this.audio.playUiClick();
      },
    });
  }

  public async init(): Promise<void> {
    await this.physics.init();

    this.arena = new Arena(this.scene, this.physics);
    this.ball = new BallController(this.scene, this.physics);
    this.boostManager = new BoostManager(this.scene, this.particles, this.audio);

    this.registerPhysicsCollisionEvents();
    this.bindWindowEvents();

    // Start menu attract mode
    this.cameraController.setMode('menu');
    this.lastTime = performance.now();
    this.loop(this.lastTime);
  }

  private registerPhysicsCollisionEvents(): void {
    this.physics.onCollision((h1, h2, started) => {
      if (!started || !this.ball) return;

      const ballHandle = this.ball.collider.handle;

      // Check goal sensor triggers
      if (
        (h1 === ballHandle && h2 === this.arena.blueGoalSensorHandle) ||
        (h2 === ballHandle && h1 === this.arena.blueGoalSensorHandle)
      ) {
        this.handleGoalScored('orange');
        return;
      }
      if (
        (h1 === ballHandle && h2 === this.arena.orangeGoalSensorHandle) ||
        (h2 === ballHandle && h1 === this.arena.orangeGoalSensorHandle)
      ) {
        this.handleGoalScored('blue');
        return;
      }

      // Check car-to-ball collision
      if (h1 === ballHandle || h2 === ballHandle) {
        const otherHandle = h1 === ballHandle ? h2 : h1;
        const hittingCar = this.cars.find((c) => c.collider.handle === otherHandle);
        if (hittingCar) {
          this.ball.registerTouch(hittingCar.team, hittingCar.name);

          // Arcade hit pop amplification along car->ball direction
          hittingCar.getPosition(this.tmpCarPos);
          hittingCar.getVelocity(this.tmpCarVel);
          this.ball.getPosition(this.tmpBallPos);
          this.ball.getVelocity(this.tmpBallVel);

          const relSpeed = this.tmpCarVel.distanceTo(this.tmpBallVel);
          const intensity = Math.min(1, relSpeed / 48);

          const hitDir = new THREE.Vector3().subVectors(this.tmpBallPos, this.tmpCarPos).normalize();
          const bonusPop = 4.5 + intensity * 7.5 + (hittingCar.isBoosting ? 4.0 : 0);
          const ballMass = this.ball.body.mass();
          this.ball.body.applyImpulse(
            {
              x: hitDir.x * bonusPop * ballMass,
              y: (hitDir.y * bonusPop + 2.2) * ballMass,
              z: hitDir.z * bonusPop * ballMass,
            },
            true
          );

          const teamHex = hittingCar.team === 'blue' ? 0x1b8cff : 0xff6b1a;
          this.particles.emitBallImpact(
            this.tmpBallPos.x,
            this.tmpBallPos.y,
            this.tmpBallPos.z,
            intensity,
            teamHex
          );
          this.audio.playBallHit(intensity);

          if (hittingCar.isPlayer) {
            this.scoreManager.stats.playerTouches++;
            if (this.tmpBallVel.z > 8 || hitDir.z > 0.55) {
              this.scoreManager.stats.playerShots++;
            }
            this.cameraController.addShake(intensity * 0.45);
          }
        } else {
          // Ball bounced off arena wall/post
          this.ball.getVelocity(this.tmpBallVel);
          const spd = this.tmpBallVel.length();
          if (spd > 12) {
            this.audio.playBallHit(Math.min(0.65, spd / 65));
          }
        }
        return;
      }

      // Check car-to-car collision
      const car1 = this.cars.find((c) => c.collider.handle === h1);
      const car2 = this.cars.find((c) => c.collider.handle === h2);
      if (car1 && car2) {
        if (car1.isPlayer || car2.isPlayer) {
          this.audio.playCarHit(0.65);
          this.cameraController.addShake(0.32);
        }
      }
    });
  }

  private handleGoalScored(scoringTeam: Team): void {
    if (
      this.scoreManager.phase !== 'playing' &&
      this.scoreManager.phase !== 'overtime'
    ) {
      return;
    }

    const isPlayerTouch =
      this.ball.lastTouchTeam === scoringTeam &&
      this.playerCar !== null &&
      this.ball.lastTouchCarName === this.playerCar.name;

    this.scoreManager.registerGoal(scoringTeam, this.ball.lastTouchCarName, isPlayerTouch);

    // Goal explosion VFX & SFX
    this.ball.getPosition(this.tmpBallPos);
    const goalHex = scoringTeam === 'blue' ? 0x1b8cff : 0xff6b1a;
    this.particles.emitGoalExplosion(this.tmpBallPos.x, this.tmpBallPos.y, this.tmpBallPos.z, goalHex);
    this.audio.playGoalExplosion();
    this.cameraController.addShake(1.4);

    // Blast nearby cars away from the goal explosion!
    for (const car of this.cars) {
      car.getPosition(this.tmpCarPos);
      const away = new THREE.Vector3().subVectors(this.tmpCarPos, this.tmpBallPos);
      const dist = Math.max(4, away.length());
      away.normalize();
      const blast = Math.min(35, 360 / dist) * car.body.mass();
      car.body.applyImpulse({ x: away.x * blast, y: (away.y + 0.5) * blast, z: away.z * blast }, true);
    }

    if (this.currentMode !== 'freeplay' && this.currentMode !== 'training') {
      this.ui.showGoalBanner(scoringTeam, this.scoreManager.lastScorerName);
    } else {
      this.ui.showGoalBanner(scoringTeam, 'GOAL!');
    }
  }

  private clearMatchEntities(): void {
    for (const car of this.cars) {
      car.dispose(this.scene);
    }
    this.cars = [];
    this.aiControllers = [];
    this.playerCar = null;
  }

  private makeAICustomization(seed: number): CarCustomization {
    const bodies: CarBodyId[] = ['interceptor', 'valkyrie', 'titan', 'phantom'];
    return {
      ...DEFAULT_CUSTOMIZATION,
      body: bodies[seed % bodies.length],
      decal: seed % 2 === 0 ? 'cybergrid' : 'apexbolt',
    };
  }

  private startMatch(mode: GameMode, difficulty: AIDifficulty): void {
    this.audio.unlock();
    this.currentMode = mode;
    this.currentDifficulty = difficulty;
    this.clearMatchEntities();
    this.removeGaragePreview();

    // Player Car (Blue Team)
    this.playerCar = new CarController(
      'player',
      'STRIKER-01',
      'blue',
      true,
      this.garageManager.customization,
      this.scene,
      this.physics,
      this.particles,
      this.audio
    );
    this.playerCar.unlimitedBoost = mode === 'freeplay' || mode === 'training';
    this.cars.push(this.playerCar);

    if (mode === '1v1') {
      const opp = new CarController(
        'ai_orange_1',
        'VORTEX-AI',
        'orange',
        false,
        this.makeAICustomization(1),
        this.scene,
        this.physics,
        this.particles,
        this.audio
      );
      this.cars.push(opp);
      this.aiControllers.push(new AIController(opp, difficulty, this.boostManager));
    } else if (mode === '2v2') {
      const mate = new CarController(
        'ai_blue_2',
        'WINGMAN-AI',
        'blue',
        false,
        this.makeAICustomization(2),
        this.scene,
        this.physics,
        this.particles,
        this.audio
      );
      const opp1 = new CarController(
        'ai_orange_1',
        'TITAN-AI',
        'orange',
        false,
        this.makeAICustomization(3),
        this.scene,
        this.physics,
        this.particles,
        this.audio
      );
      const opp2 = new CarController(
        'ai_orange_2',
        'PHANTOM-AI',
        'orange',
        false,
        this.makeAICustomization(0),
        this.scene,
        this.physics,
        this.particles,
        this.audio
      );
      this.cars.push(mate, opp1, opp2);
      this.aiControllers.push(
        new AIController(mate, difficulty, this.boostManager),
        new AIController(opp1, difficulty, this.boostManager),
        new AIController(opp2, difficulty, this.boostManager)
      );
    }

    this.scoreManager.startMatch(mode);
    this.ui.showHUD(mode === 'training');

    if (mode === 'training') {
      this.currentDrillIndex = 0;
      this.applyTrainingDrill(0);
    } else {
      this.resetKickoffPositions();
    }

    this.cameraController.setMode(this.cameraController.ballCamEnabled ? 'ball' : 'chase');
    if (this.playerCar) {
      this.playerCar.getPosition(this.tmpCarPos);
      this.playerCar.getForward(this.tmpCarFwd);
      this.cameraController.snapToCar(this.tmpCarPos, this.tmpCarFwd);
    }
  }

  private resetKickoffPositions(): void {
    this.boostManager.resetAll();
    this.ui.clearCenterBanner();

    if (this.currentMode === 'training') {
      this.applyTrainingDrill(this.currentDrillIndex);
      return;
    }

    this.ball.resetTo(0, this.ball.radius + 0.3, 0, 0, 0, 0);

    if (this.currentMode === 'freeplay') {
      this.playerCar?.resetTo(0, 0.85, -28, 0, 100);
      return;
    }

    // Standard symmetrical kickoff slots
    const blueSlots: [number, number, number][] =
      this.currentMode === '1v1'
        ? [[0, -34, 0]]
        : [
            [-14, -32, -0.32],
            [0, -46, 0],
          ];
    const orangeSlots: [number, number, number][] =
      this.currentMode === '1v1'
        ? [[0, 34, Math.PI]]
        : [
            [14, 32, Math.PI - 0.32],
            [0, 46, Math.PI],
          ];

    let bIdx = 0;
    let oIdx = 0;
    for (const car of this.cars) {
      if (car.team === 'blue') {
        const [x, z, yaw] = blueSlots[bIdx % blueSlots.length];
        car.resetTo(x, 0.85, z, yaw, 33);
        bIdx++;
      } else {
        const [x, z, yaw] = orangeSlots[oIdx % orangeSlots.length];
        car.resetTo(x, 0.85, z, yaw, 33);
        oIdx++;
      }
    }
  }

  private applyTrainingDrill(index: number): void {
    this.currentDrillIndex = (index + TRAINING_DRILLS.length) % TRAINING_DRILLS.length;
    const drill = TRAINING_DRILLS[this.currentDrillIndex];
    this.ui.clearCenterBanner();
    this.ui.setTrainingDrill(drill, this.currentDrillIndex, TRAINING_DRILLS.length);
    this.playerCar?.resetTo(drill.carPos[0], drill.carPos[1], drill.carPos[2], drill.carYaw, drill.carBoost);
    this.ball.resetTo(
      drill.ballPos[0],
      drill.ballPos[1],
      drill.ballPos[2],
      drill.ballVel[0],
      drill.ballVel[1],
      drill.ballVel[2]
    );
    this.boostManager.resetAll();
  }

  private nextTrainingDrill(): void {
    this.applyTrainingDrill(this.currentDrillIndex + 1);
  }

  private openGarage(): void {
    this.clearMatchEntities();
    this.ball.mesh.visible = false;
    this.scoreManager.phase = 'garage';
    this.cameraController.setMode('garage');
    this.rebuildGaragePreview();
    this.ui.showGarage();
  }

  private rebuildGaragePreview(): void {
    this.removeGaragePreview();
    this.garagePreview = buildCarVisuals(this.garageManager.customization, this.garageTeam);
    this.garagePreview.root.position.set(0, 0.25, 0);
    this.scene.add(this.garagePreview.root);

    if (!this.garagePlatform) {
      const geo = new THREE.CylinderGeometry(4.2, 4.6, 0.24, 32);
      const mat = new THREE.MeshStandardMaterial({
        color: 0x101c30,
        metalness: 0.75,
        roughness: 0.25,
        emissive: 0x0b3a6e,
        emissiveIntensity: 0.45,
      });
      this.garagePlatform = new THREE.Mesh(geo, mat);
      this.garagePlatform.position.set(0, 0.12, 0);
      this.scene.add(this.garagePlatform);
    }
  }

  private removeGaragePreview(): void {
    if (this.garagePreview) {
      this.scene.remove(this.garagePreview.root);
      this.garagePreview.dispose();
      this.garagePreview = null;
    }
    if (this.garagePlatform) {
      this.scene.remove(this.garagePlatform);
      this.garagePlatform.geometry.dispose();
      (this.garagePlatform.material as THREE.Material).dispose();
      this.garagePlatform = null;
    }
  }

  private closeGarage(): void {
    this.removeGaragePreview();
    this.ball.mesh.visible = true;
    this.returnToMenu();
  }

  private pauseGame(): void {
    if (
      this.scoreManager.phase === 'playing' ||
      this.scoreManager.phase === 'overtime' ||
      this.scoreManager.phase === 'countdown'
    ) {
      this.scoreManager.phase = 'paused';
      this.audio.updateCarAudio(0, 0, false, false);
      this.ui.showPause();
    }
  }

  private resumeGame(): void {
    if (this.scoreManager.phase === 'paused') {
      this.scoreManager.phase = this.scoreManager.stats.isOvertime
        ? 'overtime'
        : this.scoreManager.countdownTimer > 0 &&
            this.currentMode !== 'freeplay' &&
            this.currentMode !== 'training'
          ? 'countdown'
          : 'playing';
      this.ui.hidePause();
    }
  }

  private returnToMenu(): void {
    this.clearMatchEntities();
    this.ball.mesh.visible = true;
    this.ball.resetTo(0, this.ball.radius + 0.2, 0);
    this.scoreManager.phase = 'menu';
    this.audio.updateCarAudio(0, 0, false, false);
    this.cameraController.setMode('menu');
    this.ui.showMenu();
  }

  private readPlayerInput(): CarInput {
    const w = this.keys.has('KeyW') || this.keys.has('ArrowUp');
    const s = this.keys.has('KeyS') || this.keys.has('ArrowDown');
    const a = this.keys.has('KeyA') || this.keys.has('ArrowLeft');
    const d = this.keys.has('KeyD') || this.keys.has('ArrowRight');
    const q = this.keys.has('KeyQ');
    const e = this.keys.has('KeyE');
    const space = this.keys.has('Space');
    const shift = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    const ctrl = this.keys.has('ControlLeft') || this.keys.has('ControlRight');

    const throttle = (w ? 1 : 0) - (s ? 1 : 0);
    const steer = (a ? 1 : 0) - (d ? 1 : 0);
    const jumpJustPressed = this.jumpQueued;
    this.jumpQueued = false;

    return {
      throttle,
      steer,
      jump: space,
      jumpJustPressed,
      boost: shift,
      drift: ctrl,
      pitch: (w ? 1 : 0) - (s ? 1 : 0),
      yaw: (a ? 1 : 0) - (d ? 1 : 0),
      roll: (e ? 1 : 0) - (q ? 1 : 0),
    };
  }

  private bindWindowEvents(): void {
    window.addEventListener('resize', this.onResize);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('wheel', this.onWheel, { passive: true });
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
  }

  private onResize = (): void => {
    this.threeCamera.aspect = window.innerWidth / window.innerHeight;
    this.threeCamera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    this.audio.unlock();

    if (e.code === 'Space' && !e.repeat) {
      this.jumpQueued = true;
    }
    this.keys.add(e.code);

    if (e.code === 'Escape' && !e.repeat) {
      if (this.scoreManager.phase === 'paused') {
        this.resumeGame();
      } else if (
        this.scoreManager.phase === 'playing' ||
        this.scoreManager.phase === 'overtime' ||
        this.scoreManager.phase === 'countdown'
      ) {
        this.pauseGame();
      }
    }

    if (e.code === 'KeyC' && !e.repeat) {
      if (
        this.scoreManager.phase === 'playing' ||
        this.scoreManager.phase === 'overtime' ||
        this.scoreManager.phase === 'countdown'
      ) {
        this.cameraController.toggleBallCam();
      }
    }

    if (e.code === 'KeyR' && !e.repeat) {
      if (this.scoreManager.phase === 'playing' || this.scoreManager.phase === 'overtime') {
        if (this.currentMode === 'training') {
          this.applyTrainingDrill(this.currentDrillIndex);
        } else if (this.currentMode === 'freeplay') {
          this.playerCar?.resetTo(0, 0.85, -28, 0, 100);
          this.ball.resetTo(0, this.ball.radius + 0.2, 0);
        } else if (this.playerCar) {
          // Upright / recover car in place during match
          this.playerCar.getPosition(this.tmpCarPos);
          this.playerCar.resetTo(
            THREE.MathUtils.clamp(this.tmpCarPos.x, -36, 36),
            1.4,
            THREE.MathUtils.clamp(this.tmpCarPos.z, -56, 56),
            this.tmpCarPos.z > 0 ? Math.PI : 0,
            this.playerCar.boost
          );
        }
      }
    }

    if (e.code === 'BracketLeft') {
      this.garageManager.settings.cameraDistance = Math.max(
        8,
        this.garageManager.settings.cameraDistance - 0.5
      );
      this.ui.syncSettingsUI();
    }
    if (e.code === 'BracketRight') {
      this.garageManager.settings.cameraDistance = Math.min(
        18,
        this.garageManager.settings.cameraDistance + 0.5
      );
      this.ui.syncSettingsUI();
    }
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private onWheel = (e: WheelEvent): void => {
    if (
      this.scoreManager.phase === 'playing' ||
      this.scoreManager.phase === 'overtime'
    ) {
      const delta = e.deltaY > 0 ? 0.5 : -0.5;
      this.garageManager.settings.cameraDistance = THREE.MathUtils.clamp(
        this.garageManager.settings.cameraDistance + delta,
        8,
        18
      );
      this.ui.syncSettingsUI();
    }
  };

  private onPointerDown = (e: PointerEvent): void => {
    if (this.scoreManager.phase === 'garage') {
      this.isDraggingGarage = true;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
    }
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (!this.isDraggingGarage || this.scoreManager.phase !== 'garage') return;
    const dx = e.clientX - this.lastPointerX;
    const dy = e.clientY - this.lastPointerY;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    this.cameraController.adjustGarageOrbit(-dx * 0.008, dy * 0.005);
  };

  private onPointerUp = (): void => {
    this.isDraggingGarage = false;
  };

  private checkGoalLineFallback(): void {
    // Backup deterministic goal-line crossing check in case ball tunnels past thin sensor
    this.ball.getPosition(this.tmpBallPos);
    const halfL = ARENA_DIMS.length / 2;
    const insideX = Math.abs(this.tmpBallPos.x) < ARENA_DIMS.goalWidth / 2;
    const insideY = this.tmpBallPos.y < ARENA_DIMS.goalHeight;
    if (!insideX || !insideY) return;

    if (this.tmpBallPos.z < -halfL - this.ball.radius * 0.55) {
      this.handleGoalScored('orange');
    } else if (this.tmpBallPos.z > halfL + this.ball.radius * 0.55) {
      this.handleGoalScored('blue');
    }
  }

  private loop = (now: number): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);

    const frameDt = Math.min(0.05, (now - this.lastTime) / 1000);
    this.lastTime = now;
    this.elapsedSec += frameDt;

    const phase = this.scoreManager.phase;

    if (phase === 'garage') {
      if (this.garagePreview) {
        this.garagePreview.root.rotation.y += frameDt * 0.35;
      }
      this.cameraController.update(
        frameDt,
        this.tmpCarPos.set(0, 0.25, 0),
        this.tmpCarVel.set(0, 0, 0),
        this.tmpCarFwd.set(0, 0, 1),
        0,
        this.tmpBallPos.set(0, 2, 0)
      );
      this.arena.updateVisuals(this.elapsedSec, false);
      this.renderer.render(this.scene, this.threeCamera);
      return;
    }

    if (phase === 'menu') {
      this.ball.syncVisuals();
      this.boostManager.update(frameDt, this.elapsedSec, this.cars);
      this.arena.updateVisuals(this.elapsedSec, false);
      this.cameraController.update(
        frameDt,
        this.tmpCarPos.set(0, 0, 0),
        this.tmpCarVel.set(0, 0, 0),
        this.tmpCarFwd.set(0, 0, 1),
        0,
        this.tmpBallPos.set(0, 2, 0)
      );
      this.renderer.render(this.scene, this.threeCamera);
      return;
    }

    if (phase !== 'paused' && phase !== 'ended') {
      // Score / timer / countdown state machine
      this.scoreManager.update(
        frameDt,
        (tick) => {
          this.audio.playCountdown(false);
          this.ui.showCountdown(String(tick));
        },
        () => {
          this.audio.playCountdown(true);
          this.ui.showCountdown('GO!');
          window.setTimeout(() => {
            if (
              this.scoreManager.phase === 'playing' ||
              this.scoreManager.phase === 'overtime'
            ) {
              this.ui.clearCenterBanner();
            }
          }, 650);
        },
        () => this.resetKickoffPositions(),
        () => {
          this.audio.updateCarAudio(0, 0, false, false);
          this.ui.showEndGame(this.scoreManager.stats);
        }
      );

      const controlsEnabled =
        this.scoreManager.phase === 'playing' ||
        this.scoreManager.phase === 'overtime' ||
        this.scoreManager.phase === 'goal_scored';

      let playerInputThisFrame: CarInput | null = null;

      // Step fixed-timestep physics
      this.physics.step(frameDt, (dt) => {
        if (this.playerCar) {
          if (!playerInputThisFrame) {
            playerInputThisFrame = this.readPlayerInput();
          } else {
            // Only fire jumpJustPressed on the first substep
            playerInputThisFrame.jumpJustPressed = false;
          }
          this.playerCar.stepPhysics(dt, playerInputThisFrame, controlsEnabled);
        }

        for (const ai of this.aiControllers) {
          const aiIn = ai.computeInput(dt, this.ball, this.cars);
          ai.car.stepPhysics(dt, aiIn, controlsEnabled);
        }

        this.ball.stepPhysics(dt);
        this.checkGoalLineFallback();
      });

      // Sync visual meshes & boost pads
      for (const car of this.cars) {
        car.syncVisuals(frameDt);
      }
      this.ball.syncVisuals();
      this.boostManager.update(frameDt, this.elapsedSec, this.cars);
      this.particles.update(frameDt);
      this.arena.updateVisuals(this.elapsedSec, this.scoreManager.phase === 'goal_scored');

      // Camera & Audio & HUD updates
      if (this.playerCar) {
        this.playerCar.getPosition(this.tmpCarPos);
        this.playerCar.getVelocity(this.tmpCarVel);
        this.playerCar.getForward(this.tmpCarFwd);
        this.ball.getPosition(this.tmpBallPos);

        this.cameraController.update(
          frameDt,
          this.tmpCarPos,
          this.tmpCarVel,
          this.tmpCarFwd,
          this.playerCar.speed,
          this.tmpBallPos
        );

        const throttleActive = this.keys.has('KeyW') ? 1 : this.keys.has('KeyS') ? -1 : 0;
        this.audio.updateCarAudio(
          Math.min(1, this.playerCar.speed / 58),
          controlsEnabled ? throttleActive : 0,
          this.playerCar.isBoosting,
          true
        );

        this.ui.updateHUD(
          this.scoreManager.stats.blueGoals,
          this.scoreManager.stats.orangeGoals,
          this.scoreManager.formatClock(),
          this.scoreManager.stats.isOvertime,
          this.playerCar.speed,
          this.playerCar.isSupersonic,
          this.playerCar.boost,
          this.playerCar.unlimitedBoost,
          this.cameraController.ballCamEnabled
        );
      }
    }

    this.renderer.render(this.scene, this.threeCamera);
  };

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('wheel', this.onWheel);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);

    this.clearMatchEntities();
    this.removeGaragePreview();
    this.ball.dispose();
    this.boostManager.dispose();
    this.arena.dispose();
    this.particles.dispose();
    this.physics.dispose();
    this.audio.dispose();
    this.renderer.dispose();
  }
}
