import { GameSettings } from '../types/game';

export class AudioManager {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private musicGain: GainNode | null = null;

  // Continuous engine & boost nodes
  private engineOsc: OscillatorNode | null = null;
  private engineSubOsc: OscillatorNode | null = null;
  private engineGain: GainNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;

  private boostSource: AudioBufferSourceNode | null = null;
  private boostFilter: BiquadFilterNode | null = null;
  private boostGain: GainNode | null = null;

  private noiseBuffer: AudioBuffer | null = null;
  private musicTimer: number | null = null;
  private musicStep = 0;

  private settings: GameSettings;
  private unlocked = false;

  constructor(settings: GameSettings) {
    this.settings = settings;
  }

  public unlock(): void {
    if (this.unlocked && this.ctx) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();
    this.masterGain = this.ctx.createGain();
    this.sfxGain = this.ctx.createGain();
    this.musicGain = this.ctx.createGain();

    this.sfxGain.connect(this.masterGain);
    this.musicGain.connect(this.masterGain);
    this.masterGain.connect(this.ctx.destination);

    this.applySettings(this.settings);
    this.noiseBuffer = this.createNoiseBuffer(2.0);
    this.initContinuousLoops();
    this.startMusicLoop();
    this.unlocked = true;
  }

  public applySettings(settings: GameSettings): void {
    this.settings = settings;
    if (!this.ctx || !this.masterGain || !this.sfxGain || !this.musicGain) return;
    const now = this.ctx.currentTime;
    this.masterGain.gain.setTargetAtTime(settings.masterVolume, now, 0.03);
    this.sfxGain.gain.setTargetAtTime(settings.sfxVolume, now, 0.03);
    this.musicGain.gain.setTargetAtTime(settings.musicVolume * 0.32, now, 0.05);
  }

  private createNoiseBuffer(seconds: number): AudioBuffer {
    const ctx = this.ctx!;
    const length = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private initContinuousLoops(): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer) return;

    // Engine synth
    this.engineOsc = this.ctx.createOscillator();
    this.engineSubOsc = this.ctx.createOscillator();
    this.engineFilter = this.ctx.createBiquadFilter();
    this.engineGain = this.ctx.createGain();

    this.engineOsc.type = 'sawtooth';
    this.engineOsc.frequency.value = 68;
    this.engineSubOsc.type = 'triangle';
    this.engineSubOsc.frequency.value = 34;

    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 260;
    this.engineFilter.Q.value = 2.5;
    this.engineGain.gain.value = 0;

    this.engineOsc.connect(this.engineFilter);
    this.engineSubOsc.connect(this.engineFilter);
    this.engineFilter.connect(this.engineGain);
    this.engineGain.connect(this.sfxGain);

    this.engineOsc.start();
    this.engineSubOsc.start();

    // Boost rocket roar
    this.boostSource = this.ctx.createBufferSource();
    this.boostSource.buffer = this.noiseBuffer;
    this.boostSource.loop = true;

    this.boostFilter = this.ctx.createBiquadFilter();
    this.boostFilter.type = 'bandpass';
    this.boostFilter.frequency.value = 520;
    this.boostFilter.Q.value = 1.2;

    this.boostGain = this.ctx.createGain();
    this.boostGain.gain.value = 0;

    this.boostSource.connect(this.boostFilter);
    this.boostFilter.connect(this.boostGain);
    this.boostGain.connect(this.sfxGain);
    this.boostSource.start();
  }

  public updateCarAudio(speedRatio: number, throttle: number, isBoosting: boolean, active: boolean): void {
    if (!this.ctx || !this.engineOsc || !this.engineSubOsc || !this.engineFilter || !this.engineGain || !this.boostGain || !this.boostFilter) {
      return;
    }
    const now = this.ctx.currentTime;
    if (!active) {
      this.engineGain.gain.setTargetAtTime(0, now, 0.08);
      this.boostGain.gain.setTargetAtTime(0, now, 0.05);
      return;
    }

    const baseFreq = 58 + speedRatio * 135 + Math.abs(throttle) * 28;
    this.engineOsc.frequency.setTargetAtTime(baseFreq, now, 0.05);
    this.engineSubOsc.frequency.setTargetAtTime(baseFreq * 0.5, now, 0.05);
    this.engineFilter.frequency.setTargetAtTime(220 + speedRatio * 900 + (isBoosting ? 450 : 0), now, 0.05);
    this.engineGain.gain.setTargetAtTime(0.06 + Math.abs(throttle) * 0.045 + speedRatio * 0.03, now, 0.06);

    if (isBoosting) {
      this.boostFilter.frequency.setTargetAtTime(420 + speedRatio * 680, now, 0.04);
      this.boostGain.gain.setTargetAtTime(0.24, now, 0.04);
    } else {
      this.boostGain.gain.setTargetAtTime(0, now, 0.06);
    }
  }

  public playJump(isDoubleJump: boolean): void {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = isDoubleJump ? 'square' : 'sine';
    osc.frequency.setValueAtTime(isDoubleJump ? 260 : 170, now);
    osc.frequency.exponentialRampToValueAtTime(isDoubleJump ? 640 : 390, now + 0.14);

    gain.gain.setValueAtTime(0.16, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);

    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.17);
  }

  public playBallHit(intensity: number): void {
    if (!this.ctx || !this.sfxGain) return;
    const clamped = Math.min(1, Math.max(0.12, intensity));
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(145 + clamped * 110, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.18);

    gain.gain.setValueAtTime(0.28 * clamped, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);

    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.21);
  }

  public playCarHit(intensity: number): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer) return;
    const clamped = Math.min(1, Math.max(0.1, intensity));
    const now = this.ctx.currentTime;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 650;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.18 * clamped, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);
    src.start(now);
    src.stop(now + 0.15);
  }

  public playBoostPickup(isLarge: boolean): void {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const notes = isLarge ? [523.25, 659.25, 783.99, 1046.5] : [587.33, 880];
    notes.forEach((freq, idx) => {
      const osc = this.ctx!.createOscillator();
      const gain = this.ctx!.createGain();
      osc.type = 'sine';
      const t = now + idx * 0.045;
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.11, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
      osc.connect(gain);
      gain.connect(this.sfxGain!);
      osc.start(t);
      osc.stop(t + 0.15);
    });
  }

  public playCountdown(isGo: boolean): void {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = isGo ? 'sawtooth' : 'sine';
    osc.frequency.setValueAtTime(isGo ? 880 : 440, now);
    if (isGo) {
      osc.frequency.setValueAtTime(1174.66, now + 0.09);
    }
    const dur = isGo ? 0.38 : 0.18;
    gain.gain.setValueAtTime(0.18, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  public playGoalExplosion(): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    // Sub-bass boom
    const sub = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(130, now);
    sub.frequency.exponentialRampToValueAtTime(28, now + 0.9);
    subGain.gain.setValueAtTime(0.55, now);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 1.0);
    sub.connect(subGain);
    subGain.connect(this.sfxGain);
    sub.start(now);
    sub.stop(now + 1.05);

    // Explosion blast noise
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(2200, now);
    filter.frequency.exponentialRampToValueAtTime(180, now + 1.1);
    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.38, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 1.15);
    noise.connect(filter);
    filter.connect(nGain);
    nGain.connect(this.sfxGain);
    noise.start(now);
    noise.stop(now + 1.2);

    // Stadium horn chord
    [261.63, 329.63, 392.0, 523.25].forEach((freq) => {
      const horn = this.ctx!.createOscillator();
      const hGain = this.ctx!.createGain();
      horn.type = 'sawtooth';
      horn.frequency.setValueAtTime(freq, now + 0.08);
      hGain.gain.setValueAtTime(0.06, now + 0.08);
      hGain.gain.exponentialRampToValueAtTime(0.001, now + 0.95);
      horn.connect(hGain);
      hGain.connect(this.sfxGain!);
      horn.start(now + 0.08);
      horn.stop(now + 0.98);
    });
  }

  public playUiClick(): void {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(740, now);
    osc.frequency.exponentialRampToValueAtTime(980, now + 0.045);
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.055);
  }

  private startMusicLoop(): void {
    if (this.musicTimer !== null) return;
    // 128 BPM futuristic electronic pulse
    const bassNotes = [55, 55, 65.41, 73.42, 55, 55, 82.41, 73.42];
    const arpNotes = [220, 261.63, 329.63, 440, 329.63, 261.63, 392, 329.63];

    this.musicTimer = window.setInterval(() => {
      if (!this.ctx || !this.musicGain || this.ctx.state !== 'running') return;
      if (this.settings.musicVolume <= 0.01 || this.settings.masterVolume <= 0.01) return;

      const now = this.ctx.currentTime;
      const step = this.musicStep % 8;

      // Driving synth bass
      const bass = this.ctx.createOscillator();
      const bassFilter = this.ctx.createBiquadFilter();
      const bGain = this.ctx.createGain();
      bass.type = 'sawtooth';
      bass.frequency.setValueAtTime(bassNotes[step], now);
      bassFilter.type = 'lowpass';
      bassFilter.frequency.setValueAtTime(420, now);
      bassFilter.frequency.exponentialRampToValueAtTime(140, now + 0.19);
      bGain.gain.setValueAtTime(0.18, now);
      bGain.gain.exponentialRampToValueAtTime(0.001, now + 0.21);
      bass.connect(bassFilter);
      bassFilter.connect(bGain);
      bGain.connect(this.musicGain);
      bass.start(now);
      bass.stop(now + 0.22);

      // Subtle stadium synth arpeggio
      if (this.musicStep % 2 === 0) {
        const arp = this.ctx.createOscillator();
        const aGain = this.ctx.createGain();
        arp.type = 'triangle';
        arp.frequency.setValueAtTime(arpNotes[(this.musicStep / 2) % arpNotes.length], now);
        aGain.gain.setValueAtTime(0.06, now);
        aGain.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
        arp.connect(aGain);
        aGain.connect(this.musicGain);
        arp.start(now);
        arp.stop(now + 0.36);
      }

      this.musicStep++;
    }, 234); // ~128 BPM eighth-note pulse
  }

  public dispose(): void {
    if (this.musicTimer !== null) {
      clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
    try {
      this.engineOsc?.stop();
      this.engineSubOsc?.stop();
      this.boostSource?.stop();
      void this.ctx?.close();
    } catch {
      // Ignore cleanup errors on closed audio context
    }
  }
}
