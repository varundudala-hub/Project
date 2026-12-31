import { isMobileDevice } from '../core/device';
import {
  AIDifficulty,
  CarCustomization,
  GameMode,
  GameSettings,
  MatchStats,
  Team,
  TrainingDrill,
} from '../types/game';
import {
  ACCENT_PALETTE,
  BLUE_PALETTE,
  BOOST_TRAILS,
  CAR_BODIES,
  DECAL_OPTIONS,
  ORANGE_PALETTE,
  WHEEL_STYLES,
} from '../gameplay/GarageManager';

export interface UIActions {
  onStartMatch: (mode: GameMode, difficulty: AIDifficulty) => void;
  onStartLocalMatch: () => void;
  onCreateOnlineRoom: () => void;
  onJoinOnlineRoom: (code: string) => void;
  onCancelOnlineRoom: () => void;
  onTouchKey: (code: string, pressed: boolean) => void;
  onPause: () => void;
  onOpenGarage: () => void;
  onCloseGarage: () => void;
  onGarageTeamToggle: (team: Team) => void;
  onCustomizationChange: (custom: CarCustomization) => void;
  onSettingsChange: (settings: GameSettings) => void;
  onResume: () => void;
  onRestartMatch: () => void;
  onReturnToMenu: () => void;
  onNextTrainingDrill: () => void;
  onResetTrainingDrill: () => void;
  onClickSound: () => void;
}

export class UIManager {
  private root: HTMLElement;
  private selectedMode: GameMode = '1v1';
  private selectedDifficulty: AIDifficulty = 'medium';
  private garageTab: 'body' | 'paint' | 'wheels' | 'boost' | 'decal' = 'body';
  private garageTeam: Team = 'blue';
  private settingsReturnTo: 'menu' | 'paused' = 'menu';

  // Containers
  private menuEl!: HTMLElement;
  private playModalEl!: HTMLElement;
  private practiceModalEl!: HTMLElement;
  private multiplayerModalEl!: HTMLElement;
  private settingsModalEl!: HTMLElement;
  private quitModalEl!: HTMLElement;
  private hudEl!: HTMLElement;
  private touchControlsEl!: HTMLElement;
  private pauseEl!: HTMLElement;
  private endgameEl!: HTMLElement;
  private garageEl!: HTMLElement;

  // Dynamic HUD nodes
  private blueScoreEl!: HTMLElement;
  private orangeScoreEl!: HTMLElement;
  private clockTimeEl!: HTMLElement;
  private clockOtEl!: HTMLElement;
  private speedValEl!: HTMLElement;
  private supersonicTagEl!: HTMLElement;
  private boostNumEl!: HTMLElement;
  private boostArcEl!: SVGCircleElement;
  private camBadgeEl!: HTMLElement;
  private padGuideEl?: HTMLDivElement;
  private controllerConnected = false;
  private centerBannerEl!: HTMLElement;
  private trainingBarEl!: HTMLElement;
  private trainingTitleEl!: HTMLElement;
  private trainingDescEl!: HTMLElement;

  private readonly boostCircumference = 2 * Math.PI * 56;
  private readonly boostMaxArc = this.boostCircumference * 0.75; // 270 deg sweep
  private readonly touchPointers = new Map<number, { code: string; button: HTMLButtonElement }>();

  constructor(
    private customization: CarCustomization,
    private settings: GameSettings,
    private actions: UIActions
  ) {
    const el = document.getElementById('ui-root');
    if (!el) throw new Error('Missing #ui-root');
    this.root = el;
    this.buildDOM();
    this.showMenu();
  }

  private buildDOM(): void {
    this.root.innerHTML = `
      <!-- MAIN MENU -->
      <div id="screen-menu" class="menu-screen interactive">
        <div class="brand-header">
          <div class="brand-badge">HYPER-ARENA CAR SOCCER</div>
          <div class="brand-title">TURBO STRIKE</div>
          <div class="brand-sub">Rocket-Powered Stadium League</div>
        </div>

        <div class="menu-layout">
          <div class="menu-nav">
            <button id="btn-menu-play" class="btn btn-primary">
              <span>PLAY MATCH</span><span class="btn-tag">1V1 / 2V2</span>
            </button>
            <button id="btn-menu-multiplayer" class="btn">
              <span>MULTIPLAYER</span><span class="btn-tag">LOCAL / ONLINE</span>
            </button>
            <button id="btn-menu-practice" class="btn">
              <span>PRACTICE</span><span class="btn-tag">FREE PLAY / DRILLS</span>
            </button>
            <button id="btn-menu-garage" class="btn">
              <span>GARAGE</span><span class="btn-tag">CUSTOMIZE</span>
            </button>
            <button id="btn-menu-settings" class="btn">
              <span>SETTINGS</span><span class="btn-tag">AUDIO / CAM</span>
            </button>
            <button id="btn-menu-quit" class="btn btn-danger">
              <span>QUIT</span><span class="btn-tag">EXIT</span>
            </button>
          </div>

          <div class="glass-panel controls-card">
            <h3>FLIGHT &amp; DRIVE CONTROLS</h3>
            <div class="key-grid">
              <div class="key-row"><span>Accelerate / Reverse</span><span class="kbd">W / S</span></div>
              <div class="key-row"><span>Steer / Air Yaw</span><span class="kbd">A / D</span></div>
              <div class="key-row"><span>Jump / Double Flip</span><span class="kbd">SPACE</span></div>
              <div class="key-row"><span>Rocket Boost</span><span class="kbd">SHIFT</span></div>
              <div class="key-row"><span>Powerslide / Drift</span><span class="kbd">CTRL</span></div>
              <div class="key-row"><span>Ball-Cam Toggle</span><span class="kbd">C</span></div>
              <div class="key-row"><span>Reset Car</span><span class="kbd">R</span></div>
              <div class="key-row"><span>Pause / Menu</span><span class="kbd">ESC</span></div>
            </div>
          </div>
        </div>
      </div>

      <!-- PLAY MATCH MODAL -->
      <div id="modal-play" class="modal-backdrop interactive hidden">
        <div class="glass-panel modal-card">
          <div class="modal-header">
            <h2>SELECT MATCH</h2>
            <button id="btn-play-close" class="btn btn-sm">CLOSE</button>
          </div>
          <div>
            <p style="color:var(--text-muted); font-size:0.85rem; margin-bottom:10px;">GAME MODE</p>
            <div class="mode-grid">
              <button class="option-card selected" data-mode="1v1">
                <h4>1v1 DUEL</h4>
                <p>Head-to-head tactical arena showdown against an AI striker.</p>
              </button>
              <button class="option-card" data-mode="2v2">
                <h4>2v2 DOUBLES</h4>
                <p>Team up with a smart AI wingman against two AI opponents.</p>
              </button>
            </div>
          </div>
          <div>
            <p style="color:var(--text-muted); font-size:0.85rem; margin-bottom:10px;">AI DIFFICULTY</p>
            <div class="pill-row">
              <button class="pill-btn" data-diff="easy">EASY</button>
              <button class="pill-btn selected" data-diff="medium">MEDIUM</button>
              <button class="pill-btn" data-diff="hard">HARD</button>
            </div>
          </div>
          <button id="btn-start-match" class="btn btn-primary" style="width:100%; margin-top:6px;">
            KICKOFF MATCH (5:00)
          </button>
        </div>
      </div>

      <!-- MULTIPLAYER MODAL -->
      <div id="modal-multiplayer" class="modal-backdrop interactive hidden">
        <div class="glass-panel modal-card" style="max-width:560px;">
          <div class="modal-header">
            <h2>MULTIPLAYER</h2>
            <button id="btn-multiplayer-close" class="btn btn-sm">CLOSE</button>
          </div>
          <button id="btn-start-local" class="btn btn-primary">
            LOCAL SPLIT-SCREEN
          </button>
          <p style="color:var(--text-muted); font-size:0.9rem;">
            Player 1: WASD, Space, left Shift/Ctrl. Player 2: arrow keys, Enter, right Shift/Ctrl.
          </p>
          <div class="glass-panel" style="padding:18px; display:flex; flex-direction:column; gap:12px;">
            <h3>ONLINE 1V1</h3>
            <button id="btn-create-room" class="btn">CREATE ROOM</button>
            <div style="display:flex; gap:10px;">
              <input id="room-code" maxlength="5" autocomplete="off" placeholder="ROOM CODE" />
              <button id="btn-join-room" class="btn btn-primary">JOIN</button>
            </div>
            <div style="display:flex; gap:10px; align-items:center;">
              <p id="room-status" role="status" aria-live="polite" style="color:var(--text-muted); flex:1;"></p>
              <button id="btn-copy-room" class="btn btn-sm hidden">COPY LINK</button>
            </div>
            <p style="color:var(--text-muted); font-size:0.8rem;">
              Online play needs the multiplayer server running and reachable by both players.
            </p>
          </div>
        </div>
      </div>

      <!-- PRACTICE MODAL -->
      <div id="modal-practice" class="modal-backdrop interactive hidden">
        <div class="glass-panel modal-card">
          <div class="modal-header">
            <h2>PRACTICE ARENA</h2>
            <button id="btn-practice-close" class="btn btn-sm">CLOSE</button>
          </div>
          <div class="mode-grid">
            <button id="btn-start-freeplay" class="option-card">
              <h4>FREE PLAY</h4>
              <p>Unlimited rocket boost, open stadium, hone dribbles, wall-rides, and shots.</p>
            </button>
            <button id="btn-start-training" class="option-card">
              <h4>STRIKER &amp; AERIAL TRAINING</h4>
              <p>5 curated shooting, rebound, and aerial setups with instant reset (R).</p>
            </button>
          </div>
        </div>
      </div>

      <!-- SETTINGS MODAL -->
      <div id="modal-settings" class="modal-backdrop interactive hidden">
        <div class="glass-panel modal-card">
          <div class="modal-header">
            <h2>SETTINGS</h2>
            <button id="btn-settings-close" class="btn btn-sm">DONE</button>
          </div>
          <div class="settings-list">
            <div class="setting-row">
              <label>Master Volume</label>
              <div class="setting-control">
                <input id="set-master" type="range" min="0" max="1" step="0.05" />
                <span id="val-master" class="setting-value"></span>
              </div>
            </div>
            <div class="setting-row">
              <label>SFX Volume</label>
              <div class="setting-control">
                <input id="set-sfx" type="range" min="0" max="1" step="0.05" />
                <span id="val-sfx" class="setting-value"></span>
              </div>
            </div>
            <div class="setting-row">
              <label>Music Volume</label>
              <div class="setting-control">
                <input id="set-music" type="range" min="0" max="1" step="0.05" />
                <span id="val-music" class="setting-value"></span>
              </div>
            </div>
            <div class="setting-row">
              <label>Camera Distance</label>
              <div class="setting-control">
                <input id="set-camdist" type="range" min="8" max="18" step="0.5" />
                <span id="val-camdist" class="setting-value"></span>
              </div>
            </div>
            <div class="setting-row">
              <label>Camera FOV</label>
              <div class="setting-control">
                <input id="set-fov" type="range" min="58" max="88" step="1" />
                <span id="val-fov" class="setting-value"></span>
              </div>
            </div>
            <div class="setting-row">
              <label>Camera Shake</label>
              <div class="setting-control" style="justify-content:flex-end;">
                <button id="set-shake" class="btn btn-sm"></button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- QUIT MODAL -->
      <div id="modal-quit" class="modal-backdrop interactive hidden">
        <div class="glass-panel modal-card" style="max-width:460px; text-align:center;">
          <h2>STANDBY MODE</h2>
          <p style="color:var(--text-muted);">
            Thanks for playing <strong>TURBO STRIKE</strong>! Browser tabs cannot close themselves automatically, so you can close this tab or jump right back in.
          </p>
          <button id="btn-quit-return" class="btn btn-primary">RETURN TO MAIN MENU</button>
        </div>
      </div>

      <!-- IN-GAME HUD -->
      <div id="screen-hud" class="hud-layer hidden">
        <div class="scoreboard">
          <div class="score-team blue">
            <span class="team-label">BLUE</span>
            <span id="hud-blue-score" class="team-points">0</span>
          </div>
          <div class="match-clock">
            <span id="hud-clock" class="clock-time">5:00</span>
            <span id="hud-ot" class="clock-ot hidden">OVERTIME</span>
          </div>
          <div class="score-team orange">
            <span id="hud-orange-score" class="team-points">0</span>
            <span class="team-label">ORANGE</span>
          </div>
        </div>

        <div id="touch-controls" class="touch-controls" aria-label="Touch driving controls">
          <div class="touch-dpad" aria-label="Steering and throttle">
            <button type="button" class="touch-control touch-up" data-touch-key="KeyW" aria-label="Accelerate">UP</button>
            <button type="button" class="touch-control touch-left" data-touch-key="KeyA" aria-label="Steer left">LEFT</button>
            <button type="button" class="touch-control touch-right" data-touch-key="KeyD" aria-label="Steer right">RIGHT</button>
            <button type="button" class="touch-control touch-down" data-touch-key="KeyS" aria-label="Reverse">DOWN</button>
          </div>
          <div class="touch-actions" aria-label="Car actions">
            <div class="touch-action-grid">
              <button type="button" class="touch-control touch-jump" data-touch-key="Space">JUMP</button>
              <button type="button" class="touch-control touch-boost" data-touch-key="ShiftLeft">BOOST</button>
              <button type="button" class="touch-control touch-drift" data-touch-key="ControlLeft">DRIFT</button>
              <button type="button" class="touch-control touch-camera" data-touch-key="KeyC">CAM</button>
              <button type="button" class="touch-control touch-reset" data-touch-key="KeyR">RESET</button>
            </div>
          </div>
          <button id="btn-touch-pause" type="button" class="touch-control touch-pause" aria-label="Pause match">PAUSE</button>
        </div>

        <div id="hud-training-bar" class="glass-panel training-bar hidden">
          <div class="training-info">
            <h4 id="training-title">DRILL 1/5</h4>
            <p id="training-desc">Score the kickoff roll!</p>
          </div>
          <button id="btn-train-reset" class="btn btn-sm">RESET (R)</button>
          <button id="btn-train-next" class="btn btn-sm btn-primary">NEXT DRILL</button>
        </div>

        <div id="hud-center-banner" class="center-banner"></div>

        <div class="hud-bottom-left">
          <div id="hud-cam-badge" class="cam-badge">[C] CHASE CAM &nbsp;|&nbsp;[ / ] DIST</div>
          <div class="speed-box">
            <span id="hud-speed" class="speed-val">0</span>
            <span class="speed-unit">KM/H</span>
            <span id="hud-supersonic" class="supersonic-tag hidden">SUPERSONIC</span>
          </div>
        </div>

        <div class="boost-gauge-wrap">
          <svg class="boost-svg" viewBox="0 0 140 140">
            <defs>
              <linearGradient id="boostGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stop-color="#ff6b1a" />
                <stop offset="50%" stop-color="#ffd13b" />
                <stop offset="100%" stop-color="#24f0ff" />
              </linearGradient>
            </defs>
            <circle
              class="boost-track"
              cx="70"
              cy="70"
              r="56"
              stroke-dasharray="${this.boostMaxArc} ${this.boostCircumference}"
            />
            <circle
              id="hud-boost-arc"
              class="boost-fill"
              cx="70"
              cy="70"
              r="56"
              stroke-dasharray="${this.boostMaxArc} ${this.boostCircumference}"
              stroke-dashoffset="0"
            />
          </svg>
          <div class="boost-center">
            <span id="hud-boost-num" class="boost-num">33</span>
            <span class="boost-label">BOOST</span>
          </div>
        </div>
      </div>

      <!-- PAUSE MENU -->
      <div id="screen-pause" class="modal-backdrop interactive hidden">
        <div class="glass-panel modal-card" style="max-width:400px; text-align:center;">
          <h2>MATCH PAUSED</h2>
          <button id="btn-pause-resume" class="btn btn-primary">RESUME MATCH</button>
          <button id="btn-pause-restart" class="btn">RESTART MATCH</button>
          <button id="btn-pause-settings" class="btn">SETTINGS</button>
          <button id="btn-pause-menu" class="btn btn-danger">MAIN MENU</button>
        </div>
      </div>

      <!-- ENDGAME SCREEN -->
      <div id="screen-endgame" class="modal-backdrop interactive hidden">
        <div class="glass-panel endgame-card">
          <div id="endgame-title" class="endgame-title victory">VICTORY</div>
          <div class="final-score-row">
            <span id="end-blue" style="color:var(--blue-primary)">0</span>
            <span style="font-size:1.3rem; color:var(--text-muted)">-</span>
            <span id="end-orange" style="color:var(--orange-primary)">0</span>
          </div>
          <div class="stats-grid">
            <div class="stat-box"><div id="stat-goals" class="val">0</div><div class="lbl">Goals</div></div>
            <div class="stat-box"><div id="stat-shots" class="val">0</div><div class="lbl">Shots</div></div>
            <div class="stat-box"><div id="stat-touches" class="val">0</div><div class="lbl">Touches</div></div>
          </div>
          <div style="display:flex; gap:12px; margin-top:8px;">
            <button id="btn-end-replay" class="btn btn-primary" style="flex:1;">PLAY AGAIN</button>
            <button id="btn-end-menu" class="btn" style="flex:1;">MAIN MENU</button>
          </div>
        </div>
      </div>

      <!-- GARAGE SCREEN -->
      <div id="screen-garage" class="garage-screen hidden">
        <div class="glass-panel garage-panel">
          <div class="modal-header" style="padding-bottom:10px;">
            <h2>GARAGE</h2>
            <div style="display:flex; gap:6px;">
              <button id="btn-gar-blue" class="btn btn-sm btn-primary">BLUE</button>
              <button id="btn-gar-orange" class="btn btn-sm">ORANGE</button>
            </div>
          </div>

          <div class="garage-tabs">
            <button class="pill-btn selected" data-gtab="body">BODY</button>
            <button class="pill-btn" data-gtab="paint">PAINT</button>
            <button class="pill-btn" data-gtab="wheels">WHEELS</button>
            <button class="pill-btn" data-gtab="boost">BOOST</button>
            <button class="pill-btn" data-gtab="decal">DECAL</button>
          </div>

          <div id="garage-tab-content"></div>

          <div class="garage-footer">
            <button id="btn-garage-save" class="btn btn-primary" style="flex:1;">SAVE &amp; BACK</button>
          </div>
        </div>
        <div class="glass-panel garage-hint">
          Drag mouse on screen to rotate 3D car preview
        </div>
      </div>
    `;

    this.menuEl = this.q('#screen-menu');
    this.playModalEl = this.q('#modal-play');
    this.practiceModalEl = this.q('#modal-practice');
    this.multiplayerModalEl = this.q('#modal-multiplayer');
    this.settingsModalEl = this.q('#modal-settings');
    this.quitModalEl = this.q('#modal-quit');
    this.hudEl = this.q('#screen-hud');
    this.touchControlsEl = this.q('#touch-controls');
    this.pauseEl = this.q('#screen-pause');
    this.endgameEl = this.q('#screen-endgame');
    this.garageEl = this.q('#screen-garage');

    this.blueScoreEl = this.q('#hud-blue-score');
    this.orangeScoreEl = this.q('#hud-orange-score');
    this.clockTimeEl = this.q('#hud-clock');
    this.clockOtEl = this.q('#hud-ot');
    this.speedValEl = this.q('#hud-speed');
    this.supersonicTagEl = this.q('#hud-supersonic');
    this.boostNumEl = this.q('#hud-boost-num');
    this.boostArcEl = this.q('#hud-boost-arc') as unknown as SVGCircleElement;
    this.camBadgeEl = this.q('#hud-cam-badge');
    this.centerBannerEl = this.q('#hud-center-banner');
    this.trainingBarEl = this.q('#hud-training-bar');
    this.trainingTitleEl = this.q('#training-title');
    this.trainingDescEl = this.q('#training-desc');

    this.bindEvents();
    this.syncSettingsUI();
  }

  private q(sel: string): HTMLElement {
    const el = this.root.querySelector(sel);
    if (!el) throw new Error(`Element not found: ${sel}`);
    return el as HTMLElement;
  }

  private onTouchPointerDown = (event: PointerEvent): void => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    const button = target.closest<HTMLButtonElement>('button[data-touch-key]');
    const code = button?.dataset.touchKey;
    if (!button || !code || this.touchPointers.has(event.pointerId)) return;

    event.preventDefault();
    button.setPointerCapture(event.pointerId);
    this.touchPointers.set(event.pointerId, { code, button });
    button.classList.add('is-active');
    this.actions.onTouchKey(code, true);
  };

  private onTouchPointerEnd = (event: PointerEvent): void => {
    const active = this.touchPointers.get(event.pointerId);
    if (!active) return;

    this.touchPointers.delete(event.pointerId);
    if (![...this.touchPointers.values()].some(({ button }) => button === active.button)) {
      active.button.classList.remove('is-active');
    }
    if (![...this.touchPointers.values()].some(({ code }) => code === active.code)) {
      this.actions.onTouchKey(active.code, false);
    }
  };

  private releaseTouchControls = (): void => {
    const releasedCodes = new Set<string>();
    for (const { code, button } of this.touchPointers.values()) {
      releasedCodes.add(code);
      button.classList.remove('is-active');
    }
    this.touchPointers.clear();
    releasedCodes.forEach((code) => this.actions.onTouchKey(code, false));
  };

  private bindEvents(): void {
    // Main Menu
    this.q('#btn-menu-play').onclick = () => {
      this.actions.onClickSound();
      this.playModalEl.classList.remove('hidden');
    };
    this.q('#btn-menu-practice').onclick = () => {
      this.actions.onClickSound();
      this.practiceModalEl.classList.remove('hidden');
    };
    this.q('#btn-menu-multiplayer').onclick = () => {
      this.actions.onClickSound();
      this.multiplayerModalEl.classList.remove('hidden');
    };
    this.q('#btn-menu-garage').onclick = () => {
      this.actions.onClickSound();
      this.actions.onOpenGarage();
    };
    this.q('#btn-menu-settings').onclick = () => {
      this.actions.onClickSound();
      this.settingsReturnTo = 'menu';
      this.settingsModalEl.classList.remove('hidden');
    };
    this.q('#btn-menu-quit').onclick = () => {
      this.actions.onClickSound();
      this.quitModalEl.classList.remove('hidden');
    };

    // Play Modal
    this.q('#btn-play-close').onclick = () => {
      this.actions.onClickSound();
      this.playModalEl.classList.add('hidden');
    };
    this.q('#btn-multiplayer-close').onclick = () => {
      this.actions.onClickSound();
      this.multiplayerModalEl.classList.add('hidden');
      this.actions.onCancelOnlineRoom();
    };
    this.q('#btn-start-local').onclick = () => {
      this.actions.onClickSound();
      this.multiplayerModalEl.classList.add('hidden');
      this.actions.onStartLocalMatch();
    };
    this.q('#btn-create-room').onclick = () => {
      this.actions.onClickSound();
      this.actions.onCreateOnlineRoom();
    };
    this.q('#btn-copy-room').onclick = async () => {
      const code = (this.q('#btn-copy-room') as HTMLButtonElement).dataset.roomCode;
      if (!code) return;
      const url = new URL(window.location.href);
      url.searchParams.set('room', code);
      try {
        await navigator.clipboard.writeText(url.toString());
        this.updateNetworkStatus('Invite link copied:', code);
      } catch {
        this.updateNetworkStatus(`Share this link: ${url.toString()}`);
      }
    };
    this.q('#btn-join-room').onclick = () => {
      this.actions.onClickSound();
      const code = (this.q('#room-code') as HTMLInputElement).value.trim().toUpperCase();
      this.actions.onJoinOnlineRoom(code);
    };
    this.touchControlsEl.addEventListener('pointerdown', this.onTouchPointerDown);
    window.addEventListener('pointerup', this.onTouchPointerEnd);
    window.addEventListener('pointercancel', this.onTouchPointerEnd);
    window.addEventListener('blur', this.releaseTouchControls);
    this.q('#btn-touch-pause').onclick = () => {
      this.actions.onClickSound();
      this.actions.onPause();
    };
    this.playModalEl.querySelectorAll('[data-mode]').forEach((btn) => {
      (btn as HTMLElement).onclick = () => {
        this.actions.onClickSound();
        this.selectedMode = (btn as HTMLElement).dataset.mode as GameMode;
        this.playModalEl
          .querySelectorAll('[data-mode]')
          .forEach((b) => b.classList.toggle('selected', b === btn));
      };
    });
    this.playModalEl.querySelectorAll('[data-diff]').forEach((btn) => {
      (btn as HTMLElement).onclick = () => {
        this.actions.onClickSound();
        this.selectedDifficulty = (btn as HTMLElement).dataset.diff as AIDifficulty;
        this.playModalEl
          .querySelectorAll('[data-diff]')
          .forEach((b) => b.classList.toggle('selected', b === btn));
      };
    });
    this.q('#btn-start-match').onclick = () => {
      this.actions.onClickSound();
      this.playModalEl.classList.add('hidden');
      this.actions.onStartMatch(this.selectedMode, this.selectedDifficulty);
    };

    // Practice Modal
    this.q('#btn-practice-close').onclick = () => {
      this.actions.onClickSound();
      this.practiceModalEl.classList.add('hidden');
    };
    this.q('#btn-start-freeplay').onclick = () => {
      this.actions.onClickSound();
      this.practiceModalEl.classList.add('hidden');
      this.actions.onStartMatch('freeplay', 'medium');
    };
    this.q('#btn-start-training').onclick = () => {
      this.actions.onClickSound();
      this.practiceModalEl.classList.add('hidden');
      this.actions.onStartMatch('training', 'medium');
    };

    // Quit Modal
    this.q('#btn-quit-return').onclick = () => {
      this.actions.onClickSound();
      this.quitModalEl.classList.add('hidden');
    };

    // Settings Controls
    this.q('#btn-settings-close').onclick = () => {
      this.actions.onClickSound();
      this.settingsModalEl.classList.add('hidden');
      if (this.settingsReturnTo === 'paused') {
        this.pauseEl.classList.remove('hidden');
      }
    };

    const bindRange = (id: string, valId: string, onChange: (n: number) => string) => {
      const inp = this.q(id) as HTMLInputElement;
      const valEl = this.q(valId);
      inp.oninput = () => {
        valEl.textContent = onChange(parseFloat(inp.value));
        this.actions.onSettingsChange(this.settings);
      };
    };

    bindRange('#set-master', '#val-master', (n) => {
      this.settings.masterVolume = n;
      return `${Math.round(n * 100)}%`;
    });
    bindRange('#set-sfx', '#val-sfx', (n) => {
      this.settings.sfxVolume = n;
      return `${Math.round(n * 100)}%`;
    });
    bindRange('#set-music', '#val-music', (n) => {
      this.settings.musicVolume = n;
      return `${Math.round(n * 100)}%`;
    });
    bindRange('#set-camdist', '#val-camdist', (n) => {
      this.settings.cameraDistance = n;
      return `${n.toFixed(1)}m`;
    });
    bindRange('#set-fov', '#val-fov', (n) => {
      this.settings.cameraFov = n;
      return `${Math.round(n)}°`;
    });

    this.q('#set-shake').onclick = () => {
      this.actions.onClickSound();
      this.settings.cameraShake = !this.settings.cameraShake;
      this.syncSettingsUI();
      this.actions.onSettingsChange(this.settings);
    };

    // Pause Menu
    this.q('#btn-pause-resume').onclick = () => {
      this.actions.onClickSound();
      this.actions.onResume();
    };
    this.q('#btn-pause-restart').onclick = () => {
      this.actions.onClickSound();
      this.actions.onRestartMatch();
    };
    this.q('#btn-pause-settings').onclick = () => {
      this.actions.onClickSound();
      this.pauseEl.classList.add('hidden');
      this.settingsReturnTo = 'paused';
      this.settingsModalEl.classList.remove('hidden');
    };
    this.q('#btn-pause-menu').onclick = () => {
      this.actions.onClickSound();
      this.actions.onReturnToMenu();
    };

    // Endgame
    this.q('#btn-end-replay').onclick = () => {
      this.actions.onClickSound();
      this.actions.onRestartMatch();
    };
    this.q('#btn-end-menu').onclick = () => {
      this.actions.onClickSound();
      this.actions.onReturnToMenu();
    };

    // Training HUD
    this.q('#btn-train-reset').onclick = () => {
      this.actions.onClickSound();
      this.actions.onResetTrainingDrill();
    };
    this.q('#btn-train-next').onclick = () => {
      this.actions.onClickSound();
      this.actions.onNextTrainingDrill();
    };

    // Garage
    this.q('#btn-gar-blue').onclick = () => {
      this.actions.onClickSound();
      this.garageTeam = 'blue';
      this.q('#btn-gar-blue').classList.add('btn-primary');
      this.q('#btn-gar-orange').classList.remove('btn-orange');
      this.actions.onGarageTeamToggle('blue');
      this.renderGarageTab();
    };
    this.q('#btn-gar-orange').onclick = () => {
      this.actions.onClickSound();
      this.garageTeam = 'orange';
      this.q('#btn-gar-orange').classList.add('btn-orange');
      this.q('#btn-gar-blue').classList.remove('btn-primary');
      this.actions.onGarageTeamToggle('orange');
      this.renderGarageTab();
    };
    this.garageEl.querySelectorAll('[data-gtab]').forEach((btn) => {
      (btn as HTMLElement).onclick = () => {
        this.actions.onClickSound();
        this.garageTab = (btn as HTMLElement).dataset.gtab as typeof this.garageTab;
        this.garageEl
          .querySelectorAll('[data-gtab]')
          .forEach((b) => b.classList.toggle('selected', b === btn));
        this.renderGarageTab();
      };
    });
    this.q('#btn-garage-save').onclick = () => {
      this.actions.onClickSound();
      this.actions.onCloseGarage();
    };
  }

  public syncSettingsUI(): void {
    (this.q('#set-master') as HTMLInputElement).value = String(this.settings.masterVolume);
    this.q('#val-master').textContent = `${Math.round(this.settings.masterVolume * 100)}%`;

    (this.q('#set-sfx') as HTMLInputElement).value = String(this.settings.sfxVolume);
    this.q('#val-sfx').textContent = `${Math.round(this.settings.sfxVolume * 100)}%`;

    (this.q('#set-music') as HTMLInputElement).value = String(this.settings.musicVolume);
    this.q('#val-music').textContent = `${Math.round(this.settings.musicVolume * 100)}%`;

    (this.q('#set-camdist') as HTMLInputElement).value = String(this.settings.cameraDistance);
    this.q('#val-camdist').textContent = `${this.settings.cameraDistance.toFixed(1)}m`;

    (this.q('#set-fov') as HTMLInputElement).value = String(this.settings.cameraFov);
    this.q('#val-fov').textContent = `${Math.round(this.settings.cameraFov)}°`;

    const shakeBtn = this.q('#set-shake');
    shakeBtn.textContent = this.settings.cameraShake ? 'ON' : 'OFF';
    shakeBtn.classList.toggle('btn-primary', this.settings.cameraShake);
  }

  private hideAllScreens(): void {
    this.menuEl.classList.add('hidden');
    this.hudEl.classList.add('hidden');
    this.pauseEl.classList.add('hidden');
    this.endgameEl.classList.add('hidden');
    this.garageEl.classList.add('hidden');
    this.playModalEl.classList.add('hidden');
    this.practiceModalEl.classList.add('hidden');
    this.multiplayerModalEl.classList.add('hidden');
    this.settingsModalEl.classList.add('hidden');
    this.quitModalEl.classList.add('hidden');
  }

  /** Lists the controller buttons on screen while a controller is connected. */
  public setControllerGuide(connected: boolean, visible: boolean, training: boolean): void {
    this.controllerConnected = connected;
    if (!this.padGuideEl) {
      const rows = [
        ['RT / LT', 'Drive / Reverse'],
        ['Left stick', 'Steer and tilt'],
        ['A', 'Jump (twice to dodge)'],
        ['B', 'Boost'],
        ['X', 'Drift / Air roll'],
        ['LB / RB', 'Air roll'],
        ['Y', 'Ball cam'],
        ['Back', 'Reset'],
        ['Start', 'Pause'],
        ['D-pad right', 'Next drill'],
      ];
      this.padGuideEl = document.createElement('div');
      this.padGuideEl.id = 'pad-guide';
      this.padGuideEl.className = 'pad-guide glass-panel hidden';
      this.padGuideEl.innerHTML = rows
        .map(
          ([key, action]) =>
            `<span${action === 'Next drill' ? ' data-drill' : ''}><b>${key}</b> ${action}</span>`
        )
        .join('');
      this.hudEl.parentElement!.appendChild(this.padGuideEl);
    }
    this.padGuideEl.querySelector<HTMLElement>('[data-drill]')!.hidden = !training;
    this.padGuideEl.classList.toggle('hidden', !(connected && visible));
  }

  public showMenu(): void {
    this.hideAllScreens();
    this.menuEl.classList.remove('hidden');
  }

  public updateNetworkStatus(message: string, roomCode = ''): void {
    const status = this.q('#room-status');
    status.textContent = roomCode ? `${message} ROOM CODE: ${roomCode}` : message;
    const copyButton = this.q('#btn-copy-room') as HTMLButtonElement;
    copyButton.classList.toggle('hidden', !roomCode);
    copyButton.dataset.roomCode = roomCode;
  }

  public openMultiplayerRoom(code = ''): void {
    this.hideAllScreens();
    this.multiplayerModalEl.classList.remove('hidden');
    const input = this.q('#room-code') as HTMLInputElement;
    input.value = code.toUpperCase();
  }

  public showHUD(isTraining: boolean): void {
    this.hideAllScreens();
    this.hudEl.classList.remove('hidden');
    this.trainingBarEl.classList.toggle('hidden', !isTraining);
    this.centerBannerEl.innerHTML = '';
  }

  public showPause(): void {
    this.pauseEl.classList.remove('hidden');
  }

  public hidePause(): void {
    this.pauseEl.classList.add('hidden');
    this.settingsModalEl.classList.add('hidden');
  }

  public showGarage(): void {
    this.hideAllScreens();
    this.garageEl.classList.remove('hidden');
    this.renderGarageTab();
  }

  public showEndGame(stats: MatchStats, playerTeam: Team = 'blue'): void {
    this.pauseEl.classList.add('hidden');
    this.endgameEl.classList.remove('hidden');

    const title = this.q('#endgame-title');
    const isWin = stats.winner === playerTeam;
    title.textContent = isWin ? 'VICTORY!' : 'DEFEAT';
    title.className = `endgame-title ${isWin ? 'victory' : 'defeat'}`;

    this.q('#end-blue').textContent = String(stats.blueGoals);
    this.q('#end-orange').textContent = String(stats.orangeGoals);
    this.q('#stat-goals').textContent = String(stats.playerGoals);
    this.q('#stat-shots').textContent = String(stats.playerShots);
    this.q('#stat-touches').textContent = String(stats.playerTouches);
  }

  public updateHUD(
    blueGoals: number,
    orangeGoals: number,
    clockStr: string,
    isOvertime: boolean,
    speedMps: number,
    isSupersonic: boolean,
    boost: number,
    unlimitedBoost: boolean,
    ballCamOn: boolean
  ): void {
    this.blueScoreEl.textContent = String(blueGoals);
    this.orangeScoreEl.textContent = String(orangeGoals);
    this.clockTimeEl.textContent = clockStr;
    this.clockOtEl.classList.toggle('hidden', !isOvertime);

    const kmh = Math.round(speedMps * 3.6);
    this.speedValEl.textContent = String(kmh);
    this.supersonicTagEl.classList.toggle('hidden', !isSupersonic);

    const boostVal = unlimitedBoost ? 100 : Math.round(boost);
    this.boostNumEl.textContent = unlimitedBoost ? 'INF' : String(boostVal);
    const offset = this.boostMaxArc * (1 - boostVal / 100);
    this.boostArcEl.style.strokeDashoffset = String(offset);

    const cameraLabel = ballCamOn ? 'BALL CAM ON' : 'CHASE CAM';
    const touchLayout = isMobileDevice();
    const cameraHint = this.controllerConnected
      ? `[Y] ${cameraLabel}`
      : touchLayout
        ? cameraLabel
        : `[C] ${cameraLabel} | [ / ] DIST`;
    if (this.camBadgeEl.textContent !== cameraHint) {
      this.camBadgeEl.textContent = cameraHint;
    }
    this.camBadgeEl.classList.toggle('ballcam-on', ballCamOn);
  }

  public setTrainingDrill(drill: TrainingDrill, index: number, total: number): void {
    this.trainingTitleEl.textContent = `DRILL ${index + 1}/${total}: ${drill.title}`;
    this.trainingDescEl.textContent = drill.description;
  }

  public showCountdown(text: string): void {
    this.centerBannerEl.innerHTML = `<div class="countdown-text">${text}</div>`;
  }

  public showGoalBanner(team: Team, scorerName: string): void {
    const label = team === 'blue' ? 'BLUE SCORES!' : 'ORANGE SCORES!';
    this.centerBannerEl.innerHTML = `
      <div class="goal-banner ${team}">
        <h1>${label}</h1>
        <p>SCORED BY ${scorerName}</p>
      </div>
    `;
  }

  public clearCenterBanner(): void {
    this.centerBannerEl.innerHTML = '';
  }

  private renderGarageTab(): void {
    const container = this.q('#garage-tab-content');
    const c = this.customization;

    if (this.garageTab === 'body') {
      container.innerHTML = `<div class="garage-options">
        ${CAR_BODIES.map(
          (b) => `
          <button class="option-card ${c.body === b.id ? 'selected' : ''}" data-val="${b.id}">
            <h4>${b.label}</h4>
            <p>${b.desc}</p>
          </button>`
        ).join('')}
      </div>`;
      container.querySelectorAll('[data-val]').forEach((el) => {
        (el as HTMLElement).onclick = () => {
          this.actions.onClickSound();
          c.body = (el as HTMLElement).dataset.val as typeof c.body;
          this.actions.onCustomizationChange(c);
          this.renderGarageTab();
        };
      });
    } else if (this.garageTab === 'paint') {
      const primaries = this.garageTeam === 'blue' ? BLUE_PALETTE : ORANGE_PALETTE;
      const curPrimary = this.garageTeam === 'blue' ? c.bluePrimary : c.orangePrimary;
      const curAccent = this.garageTeam === 'blue' ? c.blueAccent : c.orangeAccent;

      container.innerHTML = `
        <div style="display:flex; flex-direction:column; gap:14px;">
          <div>
            <p style="font-size:0.8rem; color:var(--text-muted); margin-bottom:8px;">PRIMARY PAINT (${this.garageTeam.toUpperCase()})</p>
            <div class="color-swatches" id="sw-primary">
              ${primaries
                .map(
                  (hex) =>
                    `<button class="swatch ${curPrimary === hex ? 'selected' : ''}" style="background:${hex}" data-hex="${hex}"></button>`
                )
                .join('')}
            </div>
          </div>
          <div>
            <p style="font-size:0.8rem; color:var(--text-muted); margin-bottom:8px;">NEON &amp; DECAL ACCENT</p>
            <div class="color-swatches" id="sw-accent">
              ${ACCENT_PALETTE.map(
                (hex) =>
                  `<button class="swatch ${curAccent === hex ? 'selected' : ''}" style="background:${hex}" data-hex="${hex}"></button>`
              ).join('')}
            </div>
          </div>
        </div>`;

      container.querySelectorAll('#sw-primary [data-hex]').forEach((el) => {
        (el as HTMLElement).onclick = () => {
          this.actions.onClickSound();
          const hex = (el as HTMLElement).dataset.hex!;
          if (this.garageTeam === 'blue') c.bluePrimary = hex;
          else c.orangePrimary = hex;
          this.actions.onCustomizationChange(c);
          this.renderGarageTab();
        };
      });
      container.querySelectorAll('#sw-accent [data-hex]').forEach((el) => {
        (el as HTMLElement).onclick = () => {
          this.actions.onClickSound();
          const hex = (el as HTMLElement).dataset.hex!;
          if (this.garageTeam === 'blue') c.blueAccent = hex;
          else c.orangeAccent = hex;
          this.actions.onCustomizationChange(c);
          this.renderGarageTab();
        };
      });
    } else if (this.garageTab === 'wheels') {
      container.innerHTML = `<div class="garage-options">
        ${WHEEL_STYLES.map(
          (w) => `
          <button class="option-card ${c.wheels === w.id ? 'selected' : ''}" data-val="${w.id}">
            <h4>${w.label}</h4>
          </button>`
        ).join('')}
      </div>`;
      container.querySelectorAll('[data-val]').forEach((el) => {
        (el as HTMLElement).onclick = () => {
          this.actions.onClickSound();
          c.wheels = (el as HTMLElement).dataset.val as typeof c.wheels;
          this.actions.onCustomizationChange(c);
          this.renderGarageTab();
        };
      });
    } else if (this.garageTab === 'boost') {
      container.innerHTML = `<div class="garage-options">
        ${BOOST_TRAILS.map(
          (b) => `
          <button class="option-card ${c.boostTrail === b.id ? 'selected' : ''}" data-val="${b.id}">
            <h4>${b.label}</h4>
          </button>`
        ).join('')}
      </div>`;
      container.querySelectorAll('[data-val]').forEach((el) => {
        (el as HTMLElement).onclick = () => {
          this.actions.onClickSound();
          c.boostTrail = (el as HTMLElement).dataset.val as typeof c.boostTrail;
          this.actions.onCustomizationChange(c);
          this.renderGarageTab();
        };
      });
    } else if (this.garageTab === 'decal') {
      container.innerHTML = `<div class="garage-options">
        ${DECAL_OPTIONS.map(
          (d) => `
          <button class="option-card ${c.decal === d.id ? 'selected' : ''}" data-val="${d.id}">
            <h4>${d.label}</h4>
          </button>`
        ).join('')}
      </div>`;
      container.querySelectorAll('[data-val]').forEach((el) => {
        (el as HTMLElement).onclick = () => {
          this.actions.onClickSound();
          c.decal = (el as HTMLElement).dataset.val as typeof c.decal;
          this.actions.onCustomizationChange(c);
          this.renderGarageTab();
        };
      });
    }
  }
}
