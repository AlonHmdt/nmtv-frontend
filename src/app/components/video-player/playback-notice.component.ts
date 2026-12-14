import { ChangeDetectionStrategy, Component, computed, effect, inject, output } from '@angular/core';
import { PlaybackRemoteService } from '../../remote/playback-remote.service';
import { PLAYBACK_CONFIRMATION_TEXT, remoteConfirmKey } from '../../remote/protocol';
import { RemoteService } from '../../remote/remote.service';
import { ModalStateService } from '../../services/modal-state.service';
import { VideoPlayerControlService } from '../../services/video-player-control.service';
import { isBackKey } from '../../utils/tv-platform.utils';

@Component({
  selector: 'app-playback-notice',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (playback.notice(); as notice) {
      <button type="button" [class.blocked]="notice === 'play'" (click)="confirm()" aria-live="polite">
        Press <kbd class="nmtv-key-label">{{confirmKey()}}</kbd> {{confirmationText[notice]}}
      </button>
    }
  `,
  styles: [`
    button {
      position: fixed; left: 50%; bottom: 60px; transform: translateX(-50%); z-index: 151;
      width: max-content; max-width: calc(100vw - 32px); border: 0; cursor: pointer;
      padding: 6px 16px; background: rgba(0,0,0,.75); color: #00ff00;
      font: 30px 'VT323','Courier New',monospace; text-transform: uppercase;
      letter-spacing: 1px; text-shadow: 2px 2px #0008; animation: notice-fade 10s ease forwards;
    }
    button:focus-visible { outline: 2px solid white; }
    @media (max-width:1024px) { button { bottom: 40px; font-size: 20px; } }
    button.blocked { top: 50%; bottom: auto; transform: translate(-50%,-50%); animation: none; }
    @keyframes notice-fade { 0%,100% { opacity: 0 } 5%,90% { opacity: 1 } }
    @media (prefers-reduced-motion:reduce) { button { animation: none; } }
  `]
})
export class PlaybackNoticeComponent {
  readonly playback = inject(PlaybackRemoteService);
  readonly resume = output<'play' | 'sound'>();
  private readonly remote = inject(RemoteService);
  protected readonly confirmKey = computed(() => remoteConfirmKey(this.remote.state().device));
  protected readonly confirmationText = PLAYBACK_CONFIRMATION_TEXT;
  private readonly modal = inject(ModalStateService);
  private readonly controls = inject(VideoPlayerControlService);

  constructor() {
    effect(onCleanup => {
      if (!this.playback.notice()) return;
      // Handle Esc/Back before the channel selector interprets it as power off.
      window.addEventListener('keydown', this.onKey, true);
      onCleanup(() => window.removeEventListener('keydown', this.onKey, true));
    });
  }

  private readonly onKey = (event: KeyboardEvent) => {
    const notice = this.playback.notice();
    if (!notice || event.defaultPrevented || this.controls.isMenuOpen() ||
        this.modal.isAnyModalOpen() || document.querySelector('dialog[open]')) return;
    const enter = event.key === 'Enter' || event.keyCode === 13;
    if (!enter && (!isBackKey(event) || notice === 'play')) return;
    if (enter && event.target instanceof Element && event.target.closest('input,textarea,select,a')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (enter) this.confirm();
    else this.playback.dismissNotice();
  };

  confirm(): void {
    const notice = this.playback.notice();
    if (!notice) return;
    this.playback.confirmNotice();
    if (notice === 'fullscreen') {
      void this.playback.enterFullscreen();
    } else {
      // A blocked player must report PLAYING before the permanent notice can go away.
      this.resume.emit(notice);
    }
  }
}
