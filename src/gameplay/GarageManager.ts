import {
  BoostTrailId,
  CarBodyId,
  CarCustomization,
  DecalId,
  GameSettings,
  WheelStyleId,
} from '../types/game';

const CUSTOM_KEY = 'turbostrike_customization_v1';
const SETTINGS_KEY = 'turbostrike_settings_v1';

export const DEFAULT_CUSTOMIZATION: CarCustomization = {
  body: 'interceptor',
  bluePrimary: '#1b8cff',
  blueAccent: '#24f0ff',
  orangePrimary: '#ff6b1a',
  orangeAccent: '#ffd13b',
  wheels: 'turbine',
  boostTrail: 'plasma',
  decal: 'stripes',
};

export const DEFAULT_SETTINGS: GameSettings = {
  masterVolume: 0.75,
  sfxVolume: 0.85,
  musicVolume: 0.5,
  cameraDistance: 12.0,
  cameraFov: 68,
  cameraShake: true,
  quality: 'high',
};

export const CAR_BODIES: { id: CarBodyId; label: string; desc: string }[] = [
  { id: 'interceptor', label: 'Interceptor', desc: 'Balanced agile striker' },
  { id: 'valkyrie', label: 'Valkyrie', desc: 'Low-slung aerodynamic wedge' },
  { id: 'titan', label: 'Titan', desc: 'Heavy armored power hitter' },
  { id: 'phantom', label: 'Phantom', desc: 'Cyber-finned precision racer' },
];

export const WHEEL_STYLES: { id: WheelStyleId; label: string }[] = [
  { id: 'turbine', label: 'Turbine' },
  { id: 'aeroblade', label: 'AeroBlade' },
  { id: 'hexspoke', label: 'HexSpoke' },
  { id: 'neonring', label: 'NeonRing' },
];

export const BOOST_TRAILS: { id: BoostTrailId; label: string }[] = [
  { id: 'plasma', label: 'Plasma Cyan' },
  { id: 'solar', label: 'Solar Flare' },
  { id: 'toxic', label: 'Toxic Neon' },
  { id: 'hyper', label: 'Hyper Violet' },
  { id: 'gold', label: 'Gold Rush' },
];

export const DECAL_OPTIONS: { id: DecalId; label: string }[] = [
  { id: 'none', label: 'Clean Metallic' },
  { id: 'stripes', label: 'Twin Stripes' },
  { id: 'cybergrid', label: 'Cyber Grid' },
  { id: 'apexbolt', label: 'Apex Bolt' },
  { id: 'flames', label: 'Ignition Flames' },
];

export const BLUE_PALETTE = ['#1b8cff', '#00d2ff', '#2554ff', '#00c49a', '#5d3bff', '#eaf4ff'];
export const ORANGE_PALETTE = ['#ff6b1a', '#ff2957', '#ffaa00', '#e63900', '#ff47a3', '#ffd13b'];
export const ACCENT_PALETTE = ['#24f0ff', '#ffffff', '#ffd13b', '#7cff3a', '#ff4df0', '#ff5722'];

export class GarageManager {
  public customization: CarCustomization;
  public settings: GameSettings;

  constructor() {
    this.customization = this.loadCustomization();
    this.settings = this.loadSettings();
  }

  private loadCustomization(): CarCustomization {
    try {
      const raw = localStorage.getItem(CUSTOM_KEY);
      if (!raw) return { ...DEFAULT_CUSTOMIZATION };
      return { ...DEFAULT_CUSTOMIZATION, ...JSON.parse(raw) };
    } catch {
      return { ...DEFAULT_CUSTOMIZATION };
    }
  }

  public saveCustomization(): void {
    try {
      localStorage.setItem(CUSTOM_KEY, JSON.stringify(this.customization));
    } catch {
      // Ignore storage errors
    }
  }

  private loadSettings(): GameSettings {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (!raw) return { ...DEFAULT_SETTINGS };
      return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }

  public saveSettings(): void {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings));
    } catch {
      // Ignore storage errors
    }
  }
}
