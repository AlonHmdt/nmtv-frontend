import { environment } from '../../environments/environment';
import {
  afterRenderEffect, ChangeDetectionStrategy, Component, effect, ElementRef,
  HostListener, inject, output, signal, viewChild
} from '@angular/core';
import { isBackKey } from '../utils/tv-platform.utils';
import { PlaybackRemoteService } from './playback-remote.service';
import { RemoteService } from './remote.service';

@Component({
  selector: 'app-remote-pairing',
  templateUrl: './remote-pairing.component.html',
  styleUrl: './remote-pairing.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class RemotePairingComponent {
  protected readonly remote = inject(RemoteService);
  protected readonly playback = inject(PlaybackRemoteService);
  protected readonly fullscreen = signal(false);
  protected readonly qr = signal('');
  protected readonly qrFailed = signal(false);
  readonly allowed = output<boolean>();
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  constructor() {
    effect(() => {
      const invite = this.remote.invite();
      this.qr.set('');
      this.qrFailed.set(false);
      if (invite) void this.renderQr(invite);
    });

    afterRenderEffect(() => {
      const dialog = this.dialog().nativeElement;
      if (!this.remote.pairingOpen()) {
        if (dialog.open) dialog.close();
        return;
      }
      if (!dialog.open) dialog.showModal();
      const prompt = this.remote.prompt();
      if (prompt === 'confirm') this.fullscreen.set(false);
      const selector = prompt === 'scan' && !this.qrFailed() ? '.nmtv-dialog-close' : '[data-primary]';
      dialog.querySelector<HTMLButtonElement>(selector)?.focus();
    });
  }

  private async renderQr(invite: string): Promise<void> {
    try {
      const {default: qrCode} = await import('qrcode');
      const url = new URL('/remote', environment.production ? 'https://nmtv.online' : location.origin);
      url.hash = new URLSearchParams({pair: invite}).toString();
      const data = await qrCode.toDataURL(url.href, {width: 464, margin: 4});
      if (invite === this.remote.invite()) this.qr.set(data);
    } catch {
      if (invite === this.remote.invite()) this.qrFailed.set(true);
    }
  }

  protected approve(code: string): void {
    if (this.remote.approve(code)) {
      // Permissions requiring a TV user gesture must run before this click returns.
      this.allowed.emit(this.fullscreen() && this.playback.canFullscreen());
    }
  }

  @HostListener('document:keydown', ['$event'])
  protected key(event: KeyboardEvent): void {
    const dialog = this.dialog().nativeElement;
    if (!dialog.open) return;
    event.stopPropagation();
    if (isBackKey(event)) {
      event.preventDefault();
      this.remote.closePairing();
    } else if (event.key.startsWith('Arrow')) {
      event.preventDefault();
      const buttons = Array.from(dialog.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
      const direction = ['ArrowLeft', 'ArrowUp'].includes(event.key) ? -1 : 1;
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      buttons[(index + direction + buttons.length) % buttons.length]?.focus();
    } else if (event.target === document && event.key === 'Enter' &&
               document.activeElement instanceof HTMLButtonElement && dialog.contains(document.activeElement)) {
      // The Android TV app dispatches Select on document instead of the focused element.
      event.preventDefault();
      document.activeElement.click();
    }
  }
}
