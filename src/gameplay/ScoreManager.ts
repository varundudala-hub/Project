import { GameMode, MatchPhase, MatchStats, Team } from '../types/game';

export class ScoreManager {
  public phase: MatchPhase = 'menu';
  public mode: GameMode = '1v1';
  public timeRemaining = 300; // 5:00
  public countdownTimer = 3.0;
  public lastCountdownInt = 4;
  public goalFreezeTimer = 0;
  public lastScorerTeam: Team | null = null;
  public lastScorerName = '';

  public stats: MatchStats = {
    blueGoals: 0,
    orangeGoals: 0,
    playerGoals: 0,
    playerShots: 0,
    playerSaves: 0,
    playerTouches: 0,
    isOvertime: false,
    winner: null,
  };

  public startMatch(mode: GameMode): void {
    this.mode = mode;
    this.timeRemaining = 300;
    this.stats = {
      blueGoals: 0,
      orangeGoals: 0,
      playerGoals: 0,
      playerShots: 0,
      playerSaves: 0,
      playerTouches: 0,
      isOvertime: false,
      winner: null,
    };
    this.lastScorerTeam = null;
    this.lastScorerName = '';

    if (mode === 'freeplay' || mode === 'training') {
      this.phase = 'playing';
    } else {
      this.beginCountdown();
    }
  }

  public beginCountdown(): void {
    this.phase = 'countdown';
    this.countdownTimer = 3.2;
    this.lastCountdownInt = 4;
  }

  public registerGoal(scoringTeam: Team, scorerName: string, isPlayerTouch: boolean): void {
    if (this.phase !== 'playing' && this.phase !== 'overtime') return;

    if (this.mode === 'freeplay' || this.mode === 'training') {
      // Quick celebration then reset drill/ball
      this.lastScorerTeam = scoringTeam;
      this.lastScorerName = scorerName || 'PLAYER';
      if (isPlayerTouch) this.stats.playerGoals++;
      this.phase = 'goal_scored';
      this.goalFreezeTimer = 2.0;
      return;
    }

    if (scoringTeam === 'blue') {
      this.stats.blueGoals++;
    } else {
      this.stats.orangeGoals++;
    }
    if (isPlayerTouch && scoringTeam === 'blue') {
      this.stats.playerGoals++;
    }

    this.lastScorerTeam = scoringTeam;
    this.lastScorerName = scorerName || (scoringTeam === 'blue' ? 'BLUE TEAM' : 'ORANGE TEAM');

    if (this.stats.isOvertime) {
      // Sudden death ends the match after celebration!
      this.phase = 'goal_scored';
      this.goalFreezeTimer = 2.6;
      this.stats.winner = scoringTeam;
    } else {
      this.phase = 'goal_scored';
      this.goalFreezeTimer = 2.8;
    }
  }

  public update(
    dt: number,
    onCountdownTick: (val: number) => void,
    onKickoffGo: () => void,
    onResetKickoff: () => void,
    onMatchEnded: () => void
  ): void {
    if (this.phase === 'countdown') {
      this.countdownTimer -= dt;
      const currentInt = Math.ceil(this.countdownTimer);
      if (currentInt < this.lastCountdownInt && currentInt >= 1 && currentInt <= 3) {
        this.lastCountdownInt = currentInt;
        onCountdownTick(currentInt);
      }
      if (this.countdownTimer <= 0) {
        this.phase = this.stats.isOvertime ? 'overtime' : 'playing';
        onKickoffGo();
      }
      return;
    }

    if (this.phase === 'goal_scored') {
      this.goalFreezeTimer -= dt;
      if (this.goalFreezeTimer <= 0) {
        if (this.stats.isOvertime && this.stats.winner) {
          this.phase = 'ended';
          onMatchEnded();
        } else if (this.mode === 'freeplay' || this.mode === 'training') {
          this.phase = 'playing';
          onResetKickoff();
        } else {
          onResetKickoff();
          this.beginCountdown();
        }
      }
      return;
    }

    if (this.phase === 'playing') {
      if (this.mode === 'freeplay' || this.mode === 'training') return;

      this.timeRemaining = Math.max(0, this.timeRemaining - dt);
      if (this.timeRemaining <= 0) {
        if (this.stats.blueGoals === this.stats.orangeGoals) {
          this.stats.isOvertime = true;
          onResetKickoff();
          this.beginCountdown();
        } else {
          this.stats.winner = this.stats.blueGoals > this.stats.orangeGoals ? 'blue' : 'orange';
          this.phase = 'ended';
          onMatchEnded();
        }
      }
    } else if (this.phase === 'overtime') {
      // Overtime counts upward!
      this.timeRemaining += dt;
    }
  }

  public formatClock(): string {
    if (this.mode === 'freeplay') return 'FREE PLAY';
    if (this.mode === 'training') return 'TRAINING';
    const secs = Math.ceil(this.timeRemaining);
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    const prefix = this.stats.isOvertime ? '+' : '';
    return `${prefix}${m}:${s.toString().padStart(2, '0')}`;
  }
}
