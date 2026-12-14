import { PlaybackRemoteService } from './playback-remote.service';

export type PlaybackSample = 'playing' | 'muted' | 'sound' | 'play' | 'waiting';

// Shared by the broadcast and Party players. The reader returns undefined when
// suspended or when the iframe hasn't caught up with the current clip.
export class PlaybackCheck {
  private timer?: number;
  private pending?: 'play' | 'sound';
  private soundShown = false;

  constructor(
    private readonly playback: PlaybackRemoteService,
    private readonly read: () => PlaybackSample | undefined,
    private readonly retry: () => void,
    private readonly blocked: () => void,
  ) {}

  reset() {
    this.cancel();
    this.soundShown = false;
    this.playback.dismissNotice('play');
    this.playback.dismissNotice('sound');
  }

  private cancel() {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.pending = undefined;
  }

  playing() {
    if (this.pending === 'play') this.cancel();
    this.playback.resolved('play');
    this.schedule();
  }

  schedule() {
    if (this.timer !== undefined) return;
    this.timer = window.setTimeout(() => this.sample(), 900);
  }

  private sample() {
    const previous = this.pending;
    this.cancel();
    const state = this.read();
    if (!state || state === 'waiting') return;
    if (state !== 'play') this.playback.resolved('play');
    if (state === 'playing' || state === 'muted') {
      this.soundShown = false;
      if (state === 'playing') this.playback.resolved('sound');
      else this.playback.dismissNotice('sound');
      return;
    }
    // YouTube does not emit a volume-change event. Re-read locally while
    // the sound notice is visible so late audio clears it without a keypress.
    if (state === 'sound' && this.soundShown) {
      if (this.playback.notice() === 'sound') this.schedule();
      return;
    }
    if (state === 'play' && this.playback.notice() === 'play') return;
    if (previous === state) {
      if (state === 'play') this.blocked();
      else {
        this.soundShown = true;
        this.playback.requestNotice('sound');
        this.schedule();
      }
      return;
    }
    this.pending = state;
    this.timer = window.setTimeout(() => this.sample(), state === 'play' ? 2200 : 1200);
    if (state === 'play') this.retry();
  }
}
