import * as THREE from 'three';
import { isMobileDevice } from './device';
import {
  AIDifficulty,
  CarBodyId,
  CarCustomization,
  CarInput,
  GameMode,
  MatchPhase,
  Team,
  TrainingDrill,
} from '../types/game';
import { ARENA_DIMS, Arena } from '../arena/Arena';
import { PostFX } from '../graphics/postfx';
import { createStadiumEnvironment } from '../graphics/environment';
import { GamepadInput, GamepadMenu, PAD } from './Gamepad';
import { hitImpulseScale, TUNING, WORLD_SCALE } from './tuning';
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
import {
  MatchSnapshot,
  MultiplayerClient,
  MultiplayerMessage,
  RigidBodySnapshot,
} from '../network/MultiplayerClient';

// Keep guest rendering slightly behind the host so packet jitter can be interpolated smoothly.
const NETWORK_SNAPSHOT_INTERPOLATION_DELAY_MS = 50;

interface TimedNetworkSnapshot {
  state: MatchSnapshot;
  receivedAt: number;
}

const lerp = (from: number, to: number, alpha: number): number => from + (to - from) * alpha;

const interpolateRigidBodySnapshot = (
  from: RigidBodySnapshot,
  to: RigidBodySnapshot,
  alpha: number
): RigidBodySnapshot => {
  const rotation = new THREE.Quaternion(...from.rotation).slerp(
    new THREE.Quaternion(...to.rotation),
    alpha
  );
  return {
    translation: [
      lerp(from.translation[0], to.translation[0], alpha),
      lerp(from.translation[1], to.translation[1], alpha),
      lerp(from.translation[2], to.translation[2], alpha),
    ],
    rotation: [rotation.x, rotation.y, rotation.z, rotation.w],
    linearVelocity: [
      lerp(from.linearVelocity[0], to.linearVelocity[0], alpha),
      lerp(from.linearVelocity[1], to.linearVelocity[1], alpha),
      lerp(from.linearVelocity[2], to.linearVelocity[2], alpha),
    ],
    angularVelocity: [
      lerp(from.angularVelocity[0], to.angularVelocity[0], alpha),
      lerp(from.angularVelocity[1], to.angularVelocity[1], alpha),
      lerp(from.angularVelocity[2], to.angularVelocity[2], alpha),
    ],
  };
};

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
  private postFx: PostFX | null = null;
  private envRenderTarget: THREE.WebGLRenderTarget | null = null;
  private scene: THREE.Scene;
  private threeCamera: THREE.PerspectiveCamera;
  private secondCamera: THREE.PerspectiveCamera;

  private physics: PhysicsManager;
  private audio: AudioManager;
  private particles: ParticleManager;
  private arena!: Arena;
  private ball!: BallController;
  private boostManager!: BoostManager;
  private cameraController!: CameraController;
  private secondCameraController: CameraController;
  private scoreManager: ScoreManager;
  private garageManager: GarageManager;
  private ui: UIManager;

  private cars: CarController[] = [];
  private playerCar: CarController | null = null;
  private localSecondCar: CarController | null = null;
  private networkRemoteCar: CarController | null = null;
  private aiControllers: AIController[] = [];
  private currentMode: GameMode = '1v1';
  private currentDifficulty: AIDifficulty = 'medium';
  private currentDrillIndex = 0;
  private playerTeam: Team = 'blue';
  private multiplayerKind: 'none' | 'local' | 'online' = 'none';
  private multiplayerRole: 'host' | 'guest' | null = null;
  private multiplayerClient: MultiplayerClient | null = null;
  private remoteInput: CarInput = this.neutralInput();
  private remoteJumpQueued = false;
  private snapshotTimer = 0;
  private networkSnapshotBuffer: TimedNetworkSnapshot[] = [];
  private networkResumePhase: MatchPhase = 'playing';

  // Garage 3D preview
  private garagePreview: BuiltCarVisuals | null = null;
  private garageTeam: Team = 'blue';
  private garagePlatform: THREE.Mesh | null = null;
  private isDraggingGarage = false;
  private lastPointerX = 0;
  private lastPointerY = 0;

  // Input state
  private keys = new Set<string>();
  private touchKeys = new Set<string>();
  private jumpQueued = false;
  private readonly gamepads = new GamepadInput();
  private readonly gamepadMenu = new GamepadMenu();
  private padJumpQueued = [false, false];
  private padGuideUntil = 0;
  private lastThrottle = 0;
  private qualityLevel = 0; // 0 = best; each step is cheaper
  private frameSamples = 0;
  private frameTimeTotal = 0;
  private secondJumpQueued = false;

  // Loop & timing
  private rafId = 0;
  private lastTime = 0;
  private elapsedSec = 0;
  private disposed = false;
  private isTouchDevice = false;

  // Reusable scratch vectors
  private readonly tmpCarPos = new THREE.Vector3();
  private readonly tmpCarVel = new THREE.Vector3();
  private readonly tmpCarFwd = new THREE.Vector3();
  private readonly tmpBallPos = new THREE.Vector3();
  private readonly tmpBallVel = new THREE.Vector3();
  private readonly lastCarBallHitTime = new Map<number, number>();

  constructor() {
    const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
    if (!canvas) throw new Error('Missing #game-canvas');
    this.canvas = canvas;
    this.isTouchDevice = isMobileDevice();
    document.body.classList.toggle('is-mobile', this.isTouchDevice);

    this.garageManager = new GarageManager();
    this.audio = new AudioManager(this.garageManager.settings);
    this.physics = new PhysicsManager();
    this.scoreManager = new ScoreManager();

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(
      Math.min(window.devicePixelRatio || 1, this.isTouchDevice ? 1.25 : 1.5)
    );
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = !this.isTouchDevice;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0x091426, 0.0027);

    this.envRenderTarget = createStadiumEnvironment(this.renderer);
    this.scene.environment = this.envRenderTarget.texture;
    this.scene.environmentIntensity = 0.9;

    this.threeCamera = new THREE.PerspectiveCamera(
      this.garageManager.settings.cameraFov,
      window.innerWidth / window.innerHeight,
      0.3,
      500
    );
    this.secondCamera = new THREE.PerspectiveCamera(
      this.garageManager.settings.cameraFov,
      window.innerWidth / 2 / window.innerHeight,
      0.3,
      500
    );

    this.particles = new ParticleManager(this.scene);
    this.cameraController = new CameraController(this.threeCamera, this.garageManager.settings);
    this.secondCameraController = new CameraController(
      this.secondCamera,
      this.garageManager.settings
    );

    if (!this.isTouchDevice) {
      // Post-processing is desktop only; mobile renders directly for a steadier frame rate.
      this.postFx = new PostFX(this.renderer, this.scene, this.threeCamera);
    }

    this.ui = new UIManager(this.garageManager.customization, this.garageManager.settings, {
      onStartMatch: (mode, diff) => this.startMatch(mode, diff),
      onStartLocalMatch: () => this.startLocalMatch(),
      onCreateOnlineRoom: () => this.connectToRoom({ type: 'create' }),
      onJoinOnlineRoom: (code) => this.connectToRoom({ type: 'join', code }),
      onCancelOnlineRoom: () => this.cancelOnlineRoom(),
      onTouchKey: (code, pressed) => this.onTouchKey(code, pressed),
      onPause: () => this.pauseGame(),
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
      onRestartMatch: () => this.restartCurrentMatch(),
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

    const roomCode = new URLSearchParams(window.location.search).get('room');
    if (roomCode && /^[A-Z0-9]{5}$/i.test(roomCode)) {
      const code = roomCode.toUpperCase();
      this.ui.openMultiplayerRoom(code);
      this.connectToRoom({ type: 'join', code });
    }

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
          const nowMs = performance.now();
          const lastHit = this.lastCarBallHitTime.get(otherHandle) ?? 0;
          if (nowMs - lastHit < 85) return;
          this.lastCarBallHitTime.set(otherHandle, nowMs);

          this.ball.registerTouch(hittingCar.team, hittingCar.name);

          // Arcade hit pop amplification blended between car->ball normal and car forward
          hittingCar.getPosition(this.tmpCarPos);
          hittingCar.getVelocity(this.tmpCarVel);
          hittingCar.getForward(this.tmpCarFwd);
          this.ball.getPosition(this.tmpBallPos);
          this.ball.getVelocity(this.tmpBallVel);

          const relSpeed = this.tmpCarVel.distanceTo(this.tmpBallVel);
          const intensity = Math.min(1, relSpeed / (46 * WORLD_SCALE * 0.5));

          const hitDir = new THREE.Vector3().subVectors(this.tmpBallPos, this.tmpCarPos);
          hitDir.y *= 0.35;
          hitDir.normalize();
          hitDir.addScaledVector(this.tmpCarFwd, -0.35 * hitDir.dot(this.tmpCarFwd)).normalize();
          const bonusPop =
            Math.min(relSpeed, 46 * WORLD_SCALE) * hitImpulseScale(relSpeed);
          const ballMass = this.ball.body.mass();
          if (bonusPop > 0.25) {
            this.ball.body.applyImpulse(
              {
                x: hitDir.x * bonusPop * ballMass,
                y: hitDir.y * bonusPop * ballMass,
                z: hitDir.z * bonusPop * ballMass,
              },
              true
            );
          }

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

    const isPlayerTouch = this.cars.some(
      (car) =>
        car.isPlayer &&
        car.team === scoringTeam &&
        car.name === this.ball.lastTouchCarName
    );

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
    this.localSecondCar = null;
    this.networkRemoteCar = null;
    this.lastCarBallHitTime.clear();
  }

  private makeAICustomization(seed: number): CarCustomization {
    const bodies: CarBodyId[] = ['interceptor', 'valkyrie', 'titan', 'phantom'];
    return {
      ...DEFAULT_CUSTOMIZATION,
      body: bodies[seed % bodies.length],
      decal: seed % 2 === 0 ? 'cybergrid' : 'apexbolt',
    };
  }

  private startMatch(
    mode: GameMode,
    difficulty: AIDifficulty,
    options: { playerTeam?: Team; includeAI?: boolean; playerName?: string } = {}
  ): void {
    this.audio.unlock();
    this.currentMode = mode;
    this.currentDifficulty = difficulty;
    this.playerTeam = options.playerTeam ?? 'blue';
    this.clearMatchEntities();
    this.removeGaragePreview();

    const playerName =
      options.playerName ??
      (this.playerTeam === 'blue' ? 'STRIKER-01' : 'ORANGE-01');
    this.playerCar = new CarController(
      options.includeAI === false ? `network-${this.playerTeam}` : 'player',
      playerName,
      this.playerTeam,
      true,
      this.garageManager.customization,
      this.scene,
      this.physics,
      this.particles,
      this.audio
    );
    this.playerCar.unlimitedBoost = mode === 'freeplay' || mode === 'training';
    this.cars.push(this.playerCar);

    if (mode === '1v1' && options.includeAI !== false) {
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
    } else if (mode === '2v2' && options.includeAI !== false) {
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

  private startLocalMatch(): void {
    this.cancelOnlineRoom();
    this.multiplayerKind = 'local';
    this.startMatch('1v1', 'medium', {
      includeAI: false,
      playerTeam: 'blue',
      playerName: 'PLAYER 1',
    });
    this.localSecondCar = new CarController(
      'local-orange',
      'PLAYER 2',
      'orange',
      true,
      this.garageManager.customization,
      this.scene,
      this.physics,
      this.particles,
      this.audio
    );
    this.cars.push(this.localSecondCar);
    this.resetKickoffPositions();
    this.localSecondCar.getPosition(this.tmpCarPos);
    this.localSecondCar.getForward(this.tmpCarFwd);
    this.secondCameraController.setMode('chase');
    this.secondCameraController.snapToCar(this.tmpCarPos, this.tmpCarFwd);
    this.onResize();
  }

  private startNetworkMatch(): void {
    if (!this.multiplayerRole || !this.multiplayerClient) return;
    this.multiplayerKind = 'online';
    const playerTeam: Team = this.multiplayerRole === 'host' ? 'blue' : 'orange';
    const remoteTeam: Team = playerTeam === 'blue' ? 'orange' : 'blue';
    this.startMatch('1v1', 'medium', {
      includeAI: false,
      playerTeam,
      playerName: `${playerTeam.toUpperCase()} PLAYER`,
    });
    this.networkRemoteCar = new CarController(
      `network-${remoteTeam}`,
      `${remoteTeam.toUpperCase()} PLAYER`,
      remoteTeam,
      false,
      this.makeAICustomization(remoteTeam === 'blue' ? 2 : 1),
      this.scene,
      this.physics,
      this.particles,
      this.audio
    );
    this.networkRemoteCar.dribbleAssistEnabled = true;
    this.cars.push(this.networkRemoteCar);
    this.resetKickoffPositions();
    this.snapshotTimer = 0;
    this.networkSnapshotBuffer = [];
  }

  private restartCurrentMatch(): void {
    if (this.multiplayerKind === 'local') {
      this.startLocalMatch();
    } else if (this.multiplayerKind === 'online' && this.multiplayerRole) {
      this.startNetworkMatch();
    } else {
      this.startMatch(this.currentMode, this.currentDifficulty);
    }
  }

  private connectToRoom(request: { type: 'create' } | { type: 'join'; code: string }): void {
    if (request.type === 'join' && !/^[A-Z0-9]{5}$/i.test(request.code)) {
      this.ui.updateNetworkStatus('Enter the 5-character room code.');
      return;
    }
    this.cancelOnlineRoom();
    this.multiplayerKind = 'online';
    this.multiplayerRole = request.type === 'create' ? 'host' : 'guest';
    this.multiplayerClient = new MultiplayerClient((message) =>
      this.handleMultiplayerMessage(message)
    );
    this.ui.updateNetworkStatus('Connecting to multiplayer server...');
    this.multiplayerClient.connect(request);
  }

  private handleMultiplayerMessage(message: MultiplayerMessage): void {
    switch (message.type) {
      case 'room-created':
        this.ui.updateNetworkStatus('Waiting for the other player. Share this code:', message.code);
        break;
      case 'room-joined':
        this.ui.updateNetworkStatus('Joined room. Waiting for the match to start...');
        break;
      case 'room-ready':
        this.ui.updateNetworkStatus('Opponent connected. Starting match...');
        this.startNetworkMatch();
        break;
      case 'room-error':
        this.ui.updateNetworkStatus(message.message);
        break;
      case 'peer-left':
        this.ui.updateNetworkStatus('Opponent disconnected.');
        if (this.multiplayerKind === 'online') this.setOnlinePauseState(true);
        break;
      case 'pause':
        this.setOnlinePauseState(true);
        break;
      case 'resume':
        this.setOnlinePauseState(false);
        break;
      case 'remote-input':
        if (this.multiplayerRole === 'host') {
          this.remoteInput = message.input;
          this.remoteJumpQueued ||= message.input.jumpJustPressed;
        }
        break;
      case 'snapshot':
        if (this.multiplayerRole === 'guest') {
          this.networkSnapshotBuffer.push({
            state: message.state,
            receivedAt: performance.now(),
          });
          if (this.networkSnapshotBuffer.length > 12) this.networkSnapshotBuffer.shift();
          this.applyNetworkSnapshotMetadata(message.state);
        }
        break;
    }
  }

  private cancelOnlineRoom(): void {
    this.multiplayerClient?.dispose();
    this.multiplayerClient = null;
    this.multiplayerRole = null;
    this.remoteInput = this.neutralInput();
    this.remoteJumpQueued = false;
    this.networkSnapshotBuffer = [];
    if (this.multiplayerKind === 'online') this.multiplayerKind = 'none';
  }

  private neutralInput(): CarInput {
    return {
      throttle: 0,
      steer: 0,
      jump: false,
      jumpJustPressed: false,
      boost: false,
      drift: false,
      pitch: 0,
      yaw: 0,
      roll: 0,
    };
  }

  private snapshotBody(
    body: CarController['body'] | BallController['body']
  ): RigidBodySnapshot {
    const position = body.translation();
    const rotation = body.rotation();
    const linearVelocity = body.linvel();
    const angularVelocity = body.angvel();
    return {
      translation: [position.x, position.y, position.z],
      rotation: [rotation.x, rotation.y, rotation.z, rotation.w],
      linearVelocity: [linearVelocity.x, linearVelocity.y, linearVelocity.z],
      angularVelocity: [angularVelocity.x, angularVelocity.y, angularVelocity.z],
    };
  }

  private applyBodySnapshot(
    body: CarController['body'] | BallController['body'],
    state: RigidBodySnapshot
  ): void {
    const [x, y, z] = state.translation;
    const [qx, qy, qz, qw] = state.rotation;
    const [vx, vy, vz] = state.linearVelocity;
    const [avx, avy, avz] = state.angularVelocity;
    body.setTranslation({ x, y, z }, true);
    body.setRotation({ x: qx, y: qy, z: qz, w: qw }, true);
    body.setLinvel({ x: vx, y: vy, z: vz }, true);
    body.setAngvel({ x: avx, y: avy, z: avz }, true);
  }

  private sendNetworkSnapshot(): void {
    if (this.multiplayerRole !== 'host' || !this.multiplayerClient) return;
    const cars: MatchSnapshot['cars'] = {};
    for (const car of this.cars) {
      cars[car.id] = { ...this.snapshotBody(car.body), boost: car.boost };
    }
    this.multiplayerClient.sendSnapshot({
      cars,
      ball: this.snapshotBody(this.ball.body),
      phase: this.scoreManager.phase,
      timeRemaining: this.scoreManager.timeRemaining,
      stats: { ...this.scoreManager.stats },
    });
  }

  private applyNetworkSnapshotBodies(snapshot: MatchSnapshot): void {
    for (const car of this.cars) {
      const state = snapshot.cars[car.id];
      if (!state) continue;
      this.applyBodySnapshot(car.body, state);
      car.boost = state.boost;
      this.tmpCarVel.set(...state.linearVelocity);
      car.speed = this.tmpCarVel.length();
      car.getForward(this.tmpCarFwd);
      car.forwardSpeed = this.tmpCarVel.dot(this.tmpCarFwd);
      car.isSupersonic = car.speed >= 48;
    }
    this.applyBodySnapshot(this.ball.body, snapshot.ball);
  }

  private applyNetworkSnapshotMetadata(snapshot: MatchSnapshot): void {
    const wasEnded = this.scoreManager.phase === 'ended';
    if (this.scoreManager.phase !== 'paused' && !wasEnded) {
      this.scoreManager.phase = snapshot.phase;
    }
    this.scoreManager.timeRemaining = snapshot.timeRemaining;
    this.scoreManager.stats = { ...snapshot.stats };
    if (!wasEnded && snapshot.phase === 'ended') {
      this.ui.showEndGame(this.scoreManager.stats, this.playerTeam);
    }
  }

  private applyBufferedNetworkSnapshot(now: number): void {
    const buffer = this.networkSnapshotBuffer;
    if (buffer.length === 0) return;

    const targetTime = now - NETWORK_SNAPSHOT_INTERPOLATION_DELAY_MS;
    while (buffer.length > 2 && buffer[1].receivedAt <= targetTime) {
      buffer.shift();
    }

    const from = buffer[0];
    const to = buffer[1];
    if (!to) {
      this.applyNetworkSnapshotBodies(from.state);
      return;
    }

    const duration = to.receivedAt - from.receivedAt;
    const alpha =
      duration > 0 ? Math.max(0, Math.min(1, (targetTime - from.receivedAt) / duration)) : 1;
    const cars: MatchSnapshot['cars'] = {};
    for (const [id, fromCar] of Object.entries(from.state.cars)) {
      const toCar = to.state.cars[id] ?? fromCar;
      cars[id] = {
        ...interpolateRigidBodySnapshot(fromCar, toCar, alpha),
        boost: lerp(fromCar.boost, toCar.boost, alpha),
      };
    }
    this.applyNetworkSnapshotBodies({
      ...to.state,
      cars,
      ball: interpolateRigidBodySnapshot(from.state.ball, to.state.ball, alpha),
    });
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
    const arcScale = Math.sqrt(TUNING.gravity / 13.8);
    this.ball.resetTo(
      drill.ballPos[0],
      drill.ballPos[1],
      drill.ballPos[2],
      drill.ballVel[0] * arcScale,
      drill.ballVel[1] * arcScale,
      drill.ballVel[2] * arcScale
    );
    this.boostManager.resetAll();
  }

  private nextTrainingDrill(): void {
    this.applyTrainingDrill(this.currentDrillIndex + 1);
  }

  private openGarage(): void {
    this.cancelOnlineRoom();
    this.multiplayerKind = 'none';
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
      if (this.multiplayerKind === 'online') {
        this.multiplayerClient?.sendControl('pause');
        return;
      }
      this.scoreManager.phase = 'paused';
      this.audio.updateCarAudio(0, 0, false, false);
      this.ui.showPause();
    }
  }

  private resumeGame(): void {
    if (this.scoreManager.phase === 'paused') {
      if (this.multiplayerKind === 'online') {
        this.multiplayerClient?.sendControl('resume');
        return;
      }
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

  private setOnlinePauseState(paused: boolean): void {
    if (paused) {
      if (
        this.scoreManager.phase !== 'playing' &&
        this.scoreManager.phase !== 'overtime' &&
        this.scoreManager.phase !== 'countdown'
      ) {
        return;
      }
      this.networkResumePhase = this.scoreManager.phase;
      this.scoreManager.phase = 'paused';
      this.audio.updateCarAudio(0, 0, false, false);
      this.ui.showPause();
    } else if (this.scoreManager.phase === 'paused') {
      this.scoreManager.phase = this.networkResumePhase;
      this.ui.hidePause();
    }
  }

  private returnToMenu(): void {
    this.cancelOnlineRoom();
    this.multiplayerKind = 'none';
    this.clearMatchEntities();
    this.ball.mesh.visible = true;
    this.ball.resetTo(0, this.ball.radius + 0.2, 0);
    this.scoreManager.phase = 'menu';
    this.audio.updateCarAudio(0, 0, false, false);
    this.cameraController.setMode('menu');
    this.onResize();
    this.ui.showMenu();
  }

  private readPlayerInput(): CarInput {
    const w = this.isControlKeyDown('KeyW') || this.isControlKeyDown('ArrowUp');
    const s = this.isControlKeyDown('KeyS') || this.isControlKeyDown('ArrowDown');
    const a = this.isControlKeyDown('KeyA') || this.isControlKeyDown('ArrowLeft');
    const d = this.isControlKeyDown('KeyD') || this.isControlKeyDown('ArrowRight');
    const q = this.isControlKeyDown('KeyQ');
    const e = this.isControlKeyDown('KeyE');
    const space = this.isControlKeyDown('Space');
    const shift =
      this.isControlKeyDown('ShiftLeft') ||
      (this.multiplayerKind !== 'local' && this.isControlKeyDown('ShiftRight'));
    const ctrl =
      this.isControlKeyDown('ControlLeft') ||
      (this.multiplayerKind !== 'local' && this.isControlKeyDown('ControlRight'));

    const throttle = (w ? 1 : 0) - (s ? 1 : 0);
    const steer = (a ? 1 : 0) - (d ? 1 : 0);
    const jumpJustPressed = this.jumpQueued;
    this.jumpQueued = false;

    return this.mergePad(0, {
      throttle,
      steer,
      jump: space,
      jumpJustPressed,
      boost: shift,
      drift: ctrl,
      pitch: (w ? 1 : 0) - (s ? 1 : 0),
      yaw: (a ? 1 : 0) - (d ? 1 : 0),
      roll: (e ? 1 : 0) - (q ? 1 : 0),
    });
  }

  private mergePad(index: number, input: CarInput): CarInput {
    const pad = this.gamepads.get(index);
    if (!pad) return input;
    const drive = pad.rightTrigger - pad.leftTrigger;
    const steer = -pad.stickX;
    const airRoll = (pad.held[PAD.RB] ? 1 : 0) - (pad.held[PAD.LB] ? 1 : 0);
    // Holding drift in the air turns the stick into air roll.
    const freeRoll = pad.held[PAD.X] && airRoll === 0;
    const pick = (keyboard: number, controller: number) => (keyboard !== 0 ? keyboard : controller);
    const jumpPressed = this.padJumpQueued[index];
    this.padJumpQueued[index] = false;
    return {
      throttle: pick(input.throttle, drive),
      steer: pick(input.steer, steer),
      jump: input.jump || !!pad.held[PAD.A],
      jumpJustPressed: input.jumpJustPressed || jumpPressed,
      boost: input.boost || !!pad.held[PAD.B],
      drift: input.drift || !!pad.held[PAD.X],
      pitch: pick(input.pitch, -pad.stickY),
      yaw: pick(input.yaw, freeRoll ? 0 : steer),
      roll: pick(input.roll, freeRoll ? pad.stickX : airRoll),
    };
  }

  /** Controller buttons that act once per press, plus menu navigation. */
  private updateGamepads(now: number): void {
    this.gamepads.poll();
    const phase = this.scoreManager.phase;
    const driving =
      phase === 'playing' ||
      phase === 'overtime' ||
      phase === 'countdown' ||
      phase === 'goal_scored';
    const paused = phase === 'paused';
    const pads = [0, 1].map((index) => this.gamepads.get(index));
    pads.forEach((pad, index) => {
      if (!pad) return;
      if (pad.pressed.some(Boolean)) this.audio.unlock();
      if (!driving) return;
      if (pad.pressed[PAD.A]) this.padJumpQueued[index] = true;
      if (pad.pressed[PAD.START]) this.pauseGame();
      if (index === 0) {
        if (pad.pressed[PAD.Y]) this.toggleBallCam();
        if (pad.pressed[PAD.BACK]) this.resetPlayerCar();
        if (pad.pressed[PAD.RIGHT] && this.currentMode === 'training') this.nextTrainingDrill();
      }
    });

    // Either controller can use the menus, one at a time.
    const menuPad =
      pads.find(
        (pad) => pad && (pad.held.some(Boolean) || pad.stickX !== 0 || pad.stickY !== 0)
      ) ?? pads[0];
    if (!driving && menuPad) {
      if (paused && menuPad.pressed[PAD.START]) this.resumeGame();
      else this.gamepadMenu.update(menuPad, now);
    }

    // Controls guide: for the first seconds of driving, and whenever paused.
    if (!driving) this.padGuideUntil = 0;
    else if (pads[0] && this.padGuideUntil === 0) this.padGuideUntil = now + 12000;
    this.ui.setControllerGuide(
      !!pads[0],
      paused || (driving && now < this.padGuideUntil),
      this.currentMode === 'training'
    );
  }

  private readSecondPlayerInput(): CarInput {
    const up = this.keys.has('ArrowUp');
    const down = this.keys.has('ArrowDown');
    const left = this.keys.has('ArrowLeft');
    const right = this.keys.has('ArrowRight');
    const throttle = (up ? 1 : 0) - (down ? 1 : 0);
    const steer = (left ? 1 : 0) - (right ? 1 : 0);
    const jumpJustPressed = this.secondJumpQueued;
    this.secondJumpQueued = false;
    return this.mergePad(1, {
      throttle,
      steer,
      jump: this.keys.has('Enter'),
      jumpJustPressed,
      boost: this.keys.has('ShiftRight'),
      drift: this.keys.has('ControlRight'),
      pitch: throttle,
      yaw: steer,
      roll: 0,
    });
  }

  private bindWindowEvents(): void {
    window.addEventListener('resize', this.onResize);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('gamepaddisconnected', this.onPadLost);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onWindowBlur);
    window.addEventListener('wheel', this.onWheel, { passive: true });
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
  }

  private isControlKeyDown(code: string): boolean {
    return this.keys.has(code) || this.touchKeys.has(code);
  }

  private pixelRatioFor(level: number): number {
    const best = Math.min(window.devicePixelRatio || 1, this.isTouchDevice ? 1.25 : 1.5);
    return best * [1, 0.8, 0.65, 0.65][level];
  }

  /** Every 45 frames, step quality down if the average is under about 45 fps. */
  private adaptQuality(milliseconds: number): void {
    // Ignore start-up hitches, hidden tabs and the lowest level.
    if (this.elapsedSec < 3 || milliseconds > 250 || this.qualityLevel >= 3) return;
    this.frameTimeTotal += milliseconds;
    if (++this.frameSamples < 45) return;
    const average = this.frameTimeTotal / this.frameSamples;
    this.frameSamples = 0;
    this.frameTimeTotal = 0;
    if (average < 22) return;
    this.qualityLevel++;
    if (this.qualityLevel >= 2) this.renderer.shadowMap.autoUpdate = false;
    this.onResize();
  }

  private onResize = (): void => {
    const pixelRatio = this.pixelRatioFor(this.qualityLevel);
    this.renderer.setPixelRatio(pixelRatio);
    const viewportWidth =
      this.multiplayerKind === 'local' ? window.innerWidth / 2 : window.innerWidth;
    this.threeCamera.aspect = viewportWidth / window.innerHeight;
    this.threeCamera.updateProjectionMatrix();
    this.secondCamera.aspect = window.innerWidth / 2 / window.innerHeight;
    this.secondCamera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.postFx?.setSize(window.innerWidth, window.innerHeight, pixelRatio);
  };

  /** Don't leave the car undriven if a controller drops out mid-match. */
  private onPadLost = (): void => {
    if (this.multiplayerKind !== 'online') this.pauseGame();
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    this.audio.unlock();

    if (e.code === 'Space' && !e.repeat) {
      this.jumpQueued = true;
    }
    if (e.code === 'Enter' && !e.repeat && this.multiplayerKind === 'local') {
      this.secondJumpQueued = true;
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
      this.toggleBallCam();
    }

    if (e.code === 'KeyR' && !e.repeat) {
      this.resetPlayerCar();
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

  private onTouchKey(code: string, pressed: boolean): void {
    if (pressed) {
      if (this.touchKeys.has(code)) return;
      this.touchKeys.add(code);
      this.audio.unlock();
      if (code === 'Space') this.jumpQueued = true;
      if (code === 'KeyC') this.toggleBallCam();
      if (code === 'KeyR') this.resetPlayerCar();
    } else {
      this.touchKeys.delete(code);
    }
  }

  private onWindowBlur = (): void => {
    this.keys.clear();
    this.touchKeys.clear();
    this.jumpQueued = false;
    this.secondJumpQueued = false;
  };

  private toggleBallCam(): void {
    if (
      this.scoreManager.phase === 'playing' ||
      this.scoreManager.phase === 'overtime' ||
      this.scoreManager.phase === 'countdown'
    ) {
      this.cameraController.toggleBallCam();
    }
  }

  private resetPlayerCar(): void {
    if (this.scoreManager.phase !== 'playing' && this.scoreManager.phase !== 'overtime') {
      return;
    }
    if (this.currentMode === 'training') {
      this.applyTrainingDrill(this.currentDrillIndex);
    } else if (this.currentMode === 'freeplay') {
      this.playerCar?.resetTo(0, 0.85, -28, 0, 100);
      this.ball.resetTo(0, this.ball.radius + 0.2, 0);
    } else if (this.playerCar) {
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

    this.adaptQuality(now - this.lastTime);
    const frameDt = Math.min(0.1, (now - this.lastTime) / 1000);
    this.lastTime = now;
    this.elapsedSec += frameDt;
    this.updateGamepads(now);

    if (this.multiplayerRole === 'guest') {
      this.applyBufferedNetworkSnapshot(now);
    }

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
      this.renderScene();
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
      this.renderScene();
      return;
    }

    if (phase !== 'paused' && phase !== 'ended') {
      if (this.multiplayerRole !== 'guest') {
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
            this.ui.showEndGame(this.scoreManager.stats, this.playerTeam);
          }
        );
      }

      const controlsEnabled =
        this.scoreManager.phase === 'playing' ||
        this.scoreManager.phase === 'overtime' ||
        this.scoreManager.phase === 'goal_scored';

      if (this.multiplayerRole === 'guest' && this.playerCar) {
        this.multiplayerClient?.sendInput(this.readPlayerInput());
      }

      let playerInputThisFrame: CarInput | null = null;
      let secondPlayerInputThisFrame: CarInput | null = null;
      let remoteInputThisFrame: CarInput | null = null;

      // The host owns match physics; guests only send inputs and render snapshots.
      if (this.multiplayerRole !== 'guest') {
        this.physics.step(
          frameDt,
          (dt) => {
            if (this.playerCar) {
              if (!playerInputThisFrame) {
                playerInputThisFrame = this.readPlayerInput();
              } else {
                playerInputThisFrame.jumpJustPressed = false;
              }
              this.playerCar.stepPhysics(dt, playerInputThisFrame, controlsEnabled);
              this.lastThrottle = playerInputThisFrame.throttle;
            }

            if (this.localSecondCar) {
              if (!secondPlayerInputThisFrame) {
                secondPlayerInputThisFrame = this.readSecondPlayerInput();
              } else {
                secondPlayerInputThisFrame.jumpJustPressed = false;
              }
              this.localSecondCar.stepPhysics(dt, secondPlayerInputThisFrame, controlsEnabled);
            }

            if (this.networkRemoteCar) {
              if (!remoteInputThisFrame) {
                remoteInputThisFrame = {
                  ...this.remoteInput,
                  jumpJustPressed: this.remoteJumpQueued,
                };
                this.remoteJumpQueued = false;
              } else {
                remoteInputThisFrame.jumpJustPressed = false;
              }
              this.networkRemoteCar.stepPhysics(dt, remoteInputThisFrame, controlsEnabled);
            }

            for (const ai of this.aiControllers) {
              const aiIn = ai.computeInput(dt, this.ball, this.cars);
              ai.car.stepPhysics(dt, aiIn, controlsEnabled);
            }

            this.ball.stepPhysics();
            this.checkGoalLineFallback();
          },
          () => {
            for (const car of this.cars) {
              car.capturePrevState();
            }
            this.ball.capturePrevState();
          },
          () => this.ball.resolveArenaBounce()
        );
      }

      // Sync visual meshes using sub-step interpolation for silky-smooth rendering
      const alpha = this.multiplayerRole === 'guest' ? 1 : this.physics.getAlpha();
      for (const car of this.cars) {
        car.syncVisuals(frameDt, alpha);
      }
      this.ball.syncVisuals(alpha);
      if (this.multiplayerRole !== 'guest') {
        this.boostManager.update(frameDt, this.elapsedSec, this.cars);
      }
      this.particles.update(frameDt);
      this.arena.updateVisuals(this.elapsedSec, this.scoreManager.phase === 'goal_scored');
      if (this.multiplayerRole === 'host') {
        this.snapshotTimer += frameDt;
        if (this.snapshotTimer >= 1 / 60) {
          this.snapshotTimer %= 1 / 60;
          this.sendNetworkSnapshot();
        }
      }

      // Camera & Audio & HUD updates using interpolated visual positions
      if (this.playerCar) {
        this.tmpCarPos.copy(this.playerCar.group.position);
        this.playerCar.getVelocity(this.tmpCarVel);
        this.tmpCarFwd.set(0, 0, 1).applyQuaternion(this.playerCar.group.quaternion).normalize();
        this.tmpBallPos.copy(this.ball.mesh.position);

        this.cameraController.update(
          frameDt,
          this.tmpCarPos,
          this.tmpCarVel,
          this.tmpCarFwd,
          this.playerCar.speed,
          this.tmpBallPos
        );

        if (this.localSecondCar) {
          this.tmpCarPos.copy(this.localSecondCar.group.position);
          this.localSecondCar.getVelocity(this.tmpCarVel);
          this.tmpCarFwd
            .set(0, 0, 1)
            .applyQuaternion(this.localSecondCar.group.quaternion)
            .normalize();
          this.secondCameraController.update(
            frameDt,
            this.tmpCarPos,
            this.tmpCarVel,
            this.tmpCarFwd,
            this.localSecondCar.speed,
            this.tmpBallPos
          );
        }

        const throttleActive = this.lastThrottle;
        this.audio.updateCarAudio(
          Math.min(1, this.playerCar.speed / TUNING.maxCarSpeed),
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

    this.renderScene();
  };

  private renderScene(): void {
    if (!this.localSecondCar) {
      if (this.postFx && this.qualityLevel < 3 && this.garageManager.settings.quality === 'high') {
        this.postFx.render(
          this.playerCar?.group.position ?? this.ball.mesh.position,
          this.playerCar?.speed ?? 0,
          this.playerCar?.isBoosting ?? false
        );
      } else {
        this.renderer.render(this.scene, this.threeCamera);
      }
      return;
    }

    const leftWidth = Math.floor(window.innerWidth / 2);
    const rightWidth = window.innerWidth - leftWidth;
    this.renderer.setScissorTest(true);
    this.renderer.setViewport(0, 0, leftWidth, window.innerHeight);
    this.renderer.setScissor(0, 0, leftWidth, window.innerHeight);
    this.renderer.render(this.scene, this.threeCamera);
    this.renderer.setViewport(leftWidth, 0, rightWidth, window.innerHeight);
    this.renderer.setScissor(leftWidth, 0, rightWidth, window.innerHeight);
    this.renderer.render(this.scene, this.secondCamera);
    this.renderer.setScissorTest(false);
    this.renderer.setViewport(0, 0, window.innerWidth, window.innerHeight);
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('gamepaddisconnected', this.onPadLost);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onWindowBlur);
    window.removeEventListener('wheel', this.onWheel);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);

    this.cancelOnlineRoom();
    this.multiplayerKind = 'none';
    this.clearMatchEntities();
    this.removeGaragePreview();
    this.ball.dispose();
    this.boostManager.dispose();
    this.arena.dispose();
    this.particles.dispose();
    this.physics.dispose();
    this.audio.dispose();
    this.postFx?.dispose();
    this.envRenderTarget?.dispose();
    this.renderer.dispose();
  }
}
