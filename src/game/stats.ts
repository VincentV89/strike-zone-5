/** Per-round combat statistics. */
export class RoundStats {
  kills = 0;
  deaths = 0;
  headshots = 0;
  shotsFired = 0;
  shotsHit = 0;
  damageDealt = 0;
  damageReceived = 0;
  duration = 0;

  /** Accuracy as a percentage 0..100 (0 when no shots were fired). */
  get accuracy(): number {
    return this.shotsFired === 0 ? 0 : (this.shotsHit / this.shotsFired) * 100;
  }

  reset(): void {
    this.kills = 0;
    this.deaths = 0;
    this.headshots = 0;
    this.shotsFired = 0;
    this.shotsHit = 0;
    this.damageDealt = 0;
    this.damageReceived = 0;
    this.duration = 0;
  }

  toJSON(): Record<string, number> {
    return {
      kills: this.kills,
      deaths: this.deaths,
      headshots: this.headshots,
      shotsFired: this.shotsFired,
      shotsHit: this.shotsHit,
      accuracy: Math.round(this.accuracy * 10) / 10,
      damageDealt: Math.round(this.damageDealt),
      damageReceived: Math.round(this.damageReceived),
      duration: Math.round(this.duration * 10) / 10,
    };
  }
}

/** Totals across rounds within one browser session. */
export class SessionStats {
  roundsWon = 0;
  roundsLost = 0;
  totalKills = 0;
  totalDeaths = 0;

  record(outcome: 'victory' | 'defeat', round: RoundStats): void {
    if (outcome === 'victory') this.roundsWon++;
    else this.roundsLost++;
    this.totalKills += round.kills;
    this.totalDeaths += round.deaths;
  }
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}
