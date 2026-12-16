const HEARTBEAT_INTERVAL_MS = 3 * 60 * 1000;

/** Report activity from an existing polling loop. */
export class UmamiHeartbeat {
  private nextAt?: number;

  constructor(private readonly event: string, private readonly isPresent?: () => boolean) {}

  sample(): void {
    const now = performance.now();
    if (this.nextAt !== undefined && now < this.nextAt) return;
    const tracker = window.umami;
    if (!tracker || navigator.onLine === false || this.isPresent?.() === false) return;

    const wasScheduled = this.nextAt !== undefined;
    this.nextAt = now + HEARTBEAT_INTERVAL_MS;
    if (!wasScheduled) return;

    try {
      void Promise.resolve(tracker.track(this.event)).catch(() => {});
    } catch {
      // Analytics must never interfere with playback.
    }
  }
}
