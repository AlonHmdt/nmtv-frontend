/** Sample actual media time. Repeated PLAYING notifications do not prove progress. */
export class PlaybackWatch {
  private lastPosition = -1;
  private since = 0;
  private step = 0;
  private lastSample = 0;

  reset(): void {
    this.lastPosition = -1;
    this.step = 0;
  }

  sample(position: number, now = performance.now()): 'resume' | 'reload' | 'skip' | undefined {
    // Ignore a suspended tab or a delayed room poll. Never jump multiple recovery steps.
    if (!Number.isFinite(position) || position < 0 || now - this.lastSample > 10000) this.reset();
    this.lastSample = now;
    if (!Number.isFinite(position) || position < 0) return;
    if (this.lastPosition < 0 || position > this.lastPosition + 0.25) {
      this.lastPosition = position;
      this.since = now;
      this.step = 0;
      return;
    }

    const elapsed = now - this.since;
    if (this.step === 0 && elapsed >= 12000) {
      this.step++;
      return 'resume';
    }
    if (this.step === 1 && elapsed >= 24000) {
      this.step++;
      return 'reload';
    }
    if (this.step === 2 && elapsed >= 50000) {
      this.step++;
      return 'skip';
    }
    return;
  }
}
