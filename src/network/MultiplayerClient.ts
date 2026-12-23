import { CarInput, MatchPhase, MatchStats } from '../types/game';

export interface RigidBodySnapshot {
  translation: [number, number, number];
  rotation: [number, number, number, number];
  linearVelocity: [number, number, number];
  angularVelocity: [number, number, number];
}

export interface MatchSnapshot {
  cars: Record<string, RigidBodySnapshot & { boost: number }>;
  ball: RigidBodySnapshot;
  phase: MatchPhase;
  timeRemaining: number;
  stats: MatchStats;
}

export type MultiplayerMessage =
  | { type: 'room-created'; code: string }
  | { type: 'room-joined'; code: string }
  | { type: 'room-ready' }
  | { type: 'room-error'; message: string }
  | { type: 'peer-left' }
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'remote-input'; input: CarInput }
  | { type: 'snapshot'; state: MatchSnapshot };

type RoomRequest = { type: 'create' } | { type: 'join'; code: string };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const isNumberArray = (value: unknown, length: number): value is number[] =>
  Array.isArray(value) &&
  value.length === length &&
  value.every((entry) => typeof entry === 'number' && Number.isFinite(entry));

const isRigidBodySnapshot = (value: unknown): value is RigidBodySnapshot =>
  isRecord(value) &&
  isNumberArray(value.translation, 3) &&
  isNumberArray(value.rotation, 4) &&
  isNumberArray(value.linearVelocity, 3) &&
  isNumberArray(value.angularVelocity, 3);

const isCarInput = (value: unknown): value is CarInput =>
  isRecord(value) &&
  typeof value.throttle === 'number' &&
  Number.isFinite(value.throttle) &&
  Math.abs(value.throttle) <= 1 &&
  typeof value.steer === 'number' &&
  Number.isFinite(value.steer) &&
  Math.abs(value.steer) <= 1 &&
  typeof value.jump === 'boolean' &&
  typeof value.jumpJustPressed === 'boolean' &&
  typeof value.boost === 'boolean' &&
  typeof value.drift === 'boolean' &&
  typeof value.pitch === 'number' &&
  Number.isFinite(value.pitch) &&
  Math.abs(value.pitch) <= 1 &&
  typeof value.yaw === 'number' &&
  Number.isFinite(value.yaw) &&
  Math.abs(value.yaw) <= 1 &&
  typeof value.roll === 'number' &&
  Number.isFinite(value.roll) &&
  Math.abs(value.roll) <= 1;

const isMatchPhase = (value: unknown): value is MatchPhase =>
  typeof value === 'string' &&
  [
    'menu',
    'garage',
    'countdown',
    'playing',
    'goal_scored',
    'overtime',
    'paused',
    'ended',
  ].includes(value);

const isMatchStats = (value: unknown): value is MatchStats =>
  isRecord(value) &&
  ['blueGoals', 'orangeGoals', 'playerGoals', 'playerShots', 'playerSaves', 'playerTouches'].every(
    (key) => typeof value[key] === 'number' && Number.isFinite(value[key])
  ) &&
  typeof value.isOvertime === 'boolean' &&
  (value.winner === null || value.winner === 'blue' || value.winner === 'orange');

const isMatchSnapshot = (value: unknown): value is MatchSnapshot => {
  if (!isRecord(value) || !isRecord(value.cars) || !isRigidBodySnapshot(value.ball)) return false;
  return (
    Object.values(value.cars).every(
      (car) =>
        isRigidBodySnapshot(car) &&
        isRecord(car) &&
        typeof car.boost === 'number' &&
        Number.isFinite(car.boost)
    ) &&
    isMatchPhase(value.phase) &&
    typeof value.timeRemaining === 'number' &&
    Number.isFinite(value.timeRemaining) &&
    isMatchStats(value.stats)
  );
};

const parseMessage = (value: unknown): MultiplayerMessage | null => {
  if (!isRecord(value) || typeof value.type !== 'string') return null;
  switch (value.type) {
    case 'room-created':
    case 'room-joined':
      return typeof value.code === 'string' ? { type: value.type, code: value.code } : null;
    case 'room-ready':
    case 'peer-left':
      return { type: value.type };
    case 'pause':
    case 'resume':
      return { type: value.type };
    case 'room-error':
      return typeof value.message === 'string'
        ? { type: value.type, message: value.message }
        : null;
    case 'remote-input':
      return isCarInput(value.input) ? { type: value.type, input: value.input } : null;
    case 'snapshot':
      return isMatchSnapshot(value.state) ? { type: value.type, state: value.state } : null;
    default:
      return null;
  }
};

export class MultiplayerClient {
  private socket: WebSocket | null = null;

  constructor(private onMessage: (message: MultiplayerMessage) => void) {}

  public connect(request: RoomRequest): void {
    const defaultProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const defaultUrl = `${defaultProtocol}//${window.location.hostname}:5174/multiplayer`;
    const socket = new WebSocket(import.meta.env.VITE_MULTIPLAYER_URL || defaultUrl);
    this.socket = socket;

    socket.addEventListener('open', () => {
      socket.send(JSON.stringify(request));
    });
    socket.addEventListener('message', (event: MessageEvent<unknown>) => {
      if (typeof event.data !== 'string') {
        this.onMessage({ type: 'room-error', message: 'Received an invalid server response.' });
        return;
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(event.data);
      } catch {
        this.onMessage({ type: 'room-error', message: 'Received an invalid server response.' });
        return;
      }
      const message = parseMessage(parsed);
      if (message) this.onMessage(message);
      else this.onMessage({ type: 'room-error', message: 'Received an invalid server response.' });
    });
    socket.addEventListener('error', () => {
      this.onMessage({
        type: 'room-error',
        message: 'Could not connect to the multiplayer server.',
      });
    });
    socket.addEventListener('close', () => {
      this.socket = null;
    });
  }

  public sendInput(input: CarInput): void {
    this.send({ type: 'input', input });
  }

  public sendSnapshot(state: MatchSnapshot): void {
    this.send({ type: 'snapshot', state });
  }

  public sendControl(type: 'pause' | 'resume'): void {
    this.send({ type });
  }

  public dispose(): void {
    this.socket?.close();
    this.socket = null;
  }

  private send(message: Record<string, unknown>): void {
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(message));
    }
  }
}
