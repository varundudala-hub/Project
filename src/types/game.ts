export type Team = 'blue' | 'orange';

export type GameMode = '1v1' | '2v2' | 'freeplay' | 'training';

export type AIDifficulty = 'easy' | 'medium' | 'hard';

export type MatchPhase =
  | 'menu'
  | 'garage'
  | 'countdown'
  | 'playing'
  | 'goal_scored'
  | 'overtime'
  | 'paused'
  | 'ended';

export type CarBodyId = 'interceptor' | 'valkyrie' | 'titan' | 'phantom';
export type WheelStyleId = 'turbine' | 'aeroblade' | 'hexspoke' | 'neonring';
export type BoostTrailId = 'plasma' | 'solar' | 'toxic' | 'hyper' | 'gold';
export type DecalId = 'none' | 'stripes' | 'cybergrid' | 'apexbolt' | 'flames';

export interface CarCustomization {
  body: CarBodyId;
  bluePrimary: string;
  blueAccent: string;
  orangePrimary: string;
  orangeAccent: string;
  wheels: WheelStyleId;
  boostTrail: BoostTrailId;
  decal: DecalId;
}

export interface GameSettings {
  masterVolume: number;
  sfxVolume: number;
  musicVolume: number;
  cameraDistance: number;
  cameraFov: number;
  cameraShake: boolean;
  quality: 'high' | 'medium';
}

export interface CarInput {
  throttle: number; // -1 to 1 (W/S)
  steer: number; // -1 to 1 (A = +1 left or -1? standardized: +1 left, -1 right)
  jump: boolean;
  jumpJustPressed: boolean;
  boost: boolean;
  drift: boolean;
  pitch: number; // W/S in air (-1 nose down, +1 nose up)
  yaw: number; // A/D in air
  roll: number; // Q/E optional air roll
}

export interface MatchStats {
  blueGoals: number;
  orangeGoals: number;
  playerGoals: number;
  playerShots: number;
  playerSaves: number;
  playerTouches: number;
  isOvertime: boolean;
  winner: Team | null;
}

export interface TrainingDrill {
  id: string;
  title: string;
  description: string;
  carPos: [number, number, number];
  carYaw: number;
  ballPos: [number, number, number];
  ballVel: [number, number, number];
  carBoost: number;
}

export interface ArenaDimensions {
  length: number; // Z axis total (-halfLength to +halfLength)
  width: number; // X axis total (-halfWidth to +halfWidth)
  height: number; // Y axis ceiling
  cornerRadius: number;
  goalWidth: number;
  goalHeight: number;
  goalDepth: number;
}
