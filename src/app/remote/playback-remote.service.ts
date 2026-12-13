import { DestroyRef, Injectable, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subject } from 'rxjs';
import { HelpersService } from '../services/helpers.service';
import { QueueService } from '../services/queue.service';
import { RemoteService } from './remote.service';

export type PlaybackNotice = 'fullscreen' | 'sound' | 'play';

type WebKitDocument = Document & {
  webkitFullscreenElement?: Element;
  webkitFullscreenEnabled?: boolean;
  webkitExitFullscreen?(): void;
};
type WebKitElement = HTMLElement & { webkitRequestFullscreen?(): void };

/** Controls shared by the broadcast player and the Party host on the big screen. */
@Injectable({ providedIn: 'root' })
export class PlaybackRemoteService {
  private readonly remote = inject(RemoteService);
  private readonly helpers = inject(HelpersService);
  private readonly vcr = inject(QueueService).oldTVEnabled;
  private readonly doc: WebKitDocument = document;
  private readonly root: WebKitElement = this.doc.documentElement;
  private readonly gesture = new Subject<void>();
  readonly allowed = this.gesture.asObservable();
  readonly fullscreen = signal(this.isFullscreen());
  readonly notice = signal<PlaybackNotice | ''>('');
  private noticeTimer?: number;
  private fullscreenAttempt = 0;

  constructor() {
    this.doc.addEventListener('fullscreenchange', this.syncFullscreen);
    this.doc.addEventListener('webkitfullscreenchange', this.syncFullscreen);
    inject(DestroyRef).onDestroy(() => {
      this.doc.removeEventListener('fullscreenchange', this.syncFullscreen);
      this.doc.removeEventListener('webkitfullscreenchange', this.syncFullscreen);
      clearTimeout(this.noticeTimer);
    });

    if (!this.remote.enabled) return;
    this.remote.commands.pipe(takeUntilDestroyed()).subscribe(({ action }) => {
      if (!this.remote.paired() || this.remote.state().off) return;
      if (action === 'vcr') this.vcr.update(on => !on);
      if (action === 'fullscreen') this.toggleFullscreen(true);
    });
    effect(() => {
      const state = { fullscreen: this.fullscreen(), vcr: this.vcr() };
      untracked(() => this.remote.update(state));
    });
    effect(() => {
      if (!this.remote.paired()) untracked(() => this.dismissNotice());
    });
  }

  /** Must run synchronously inside the TV's Allow click or key handler. */
  allow(fullscreen: boolean): void {
    this.gesture.next();
    if (fullscreen && !this.isFullscreen()) this.enterFullscreen(true);
  }

  canFullscreen(): boolean {
    return !this.helpers.isAndroidApp() && !this.helpers.isAndroidTV() &&
      !!(this.doc.fullscreenEnabled || this.doc.webkitFullscreenEnabled);
  }

  private isFullscreen(): boolean {
    return !!(this.doc.fullscreenElement || this.doc.webkitFullscreenElement);
  }

  private readonly syncFullscreen = () => {
    this.fullscreen.set(this.isFullscreen());
    if (this.fullscreen()) this.dismissNotice('fullscreen');
  };

  toggleFullscreen(fromPhone = false): void {
    if (this.isFullscreen()) this.exitFullscreen();
    else this.enterFullscreen(fromPhone);
  }

  async enterFullscreen(fromPhone = false): Promise<void> {
    if (!this.canFullscreen() || this.isFullscreen()) return;
    const attempt = ++this.fullscreenAttempt;
    try {
      if (this.root.requestFullscreen) await this.root.requestFullscreen();
      else this.root.webkitRequestFullscreen?.();
      this.syncFullscreen();
    } catch {
      // Remote messages do not carry browser user activation. Retry from a TV gesture.
      if (fromPhone && attempt === this.fullscreenAttempt && !this.isFullscreen()) {
        this.requestNotice('fullscreen');
      }
    }
  }

  async exitFullscreen(): Promise<void> {
    this.fullscreenAttempt++;
    this.dismissNotice('fullscreen');
    if (!this.isFullscreen()) return;
    try {
      if (this.doc.exitFullscreen) await this.doc.exitFullscreen();
      else this.doc.webkitExitFullscreen?.();
    } catch {
      // Browsers can refuse to exit. Keep both lamps in sync with the document.
    }
    this.syncFullscreen();
  }

  requestNotice(notice: PlaybackNotice): void {
    if (!this.remote.enabled || (this.notice() === 'play' && notice !== 'play')) return;
    clearTimeout(this.noticeTimer);
    this.notice.set(notice);
    this.remote.update({ notice });
    if (notice !== 'play') {
      this.noticeTimer = window.setTimeout(() => this.dismissNotice(notice), 10000);
    }
  }

  dismissNotice(expected?: PlaybackNotice): void {
    if (!this.notice() || (expected && expected !== this.notice())) return;
    clearTimeout(this.noticeTimer);
    this.notice.set('');
    this.remote.update({ notice: '' });
  }
}
