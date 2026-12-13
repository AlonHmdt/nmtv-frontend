import { Component, effect, ElementRef, HostListener, inject, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Channel } from '../models/video.model';
import { CustomPlaylistService } from '../services/custom-playlist.service';
import { QueueService } from '../services/queue.service';
import { isBackKey } from '../utils/tv-platform.utils';
import { isMixChannel, Mix, MixReply, parseMix } from './mix-data';
import { RemoteService } from './remote.service';

@Component({
  selector: 'app-remote-extras',
  template: `
    <dialog #setup class="vintage-texture-bg" aria-labelledby="setup-title" (close)="clearSetup()">
      <small>ANDROID TV · SETUP</small>
      <h1 id="setup-title">Get NMTV on your TV</h1>
      <p>Open Downloader on your Android TV or Fire TV and enter</p>
      <div class="code">nmtv.online/apk</div>
      <p>Review the download and confirm installation on the TV. Only install the app if you trust its source.</p>
      <button class="retro-button" autofocus (click)="setup.close()">Back to NMTV</button>
    </dialog>
  `,
  styles: [`
    dialog {
      margin:auto; color:#fff; text-align:center; font:600 18px 'Roboto Mono', monospace;
      max-width:min(92vw,540px); padding:36px; border:6px solid #171717; border-radius:24px;
      box-shadow:inset 2px 2px 3px #fff2,0 12px 60px #0008
    }
    dialog::backdrop {background:#000b}
    small {color:#ccc; letter-spacing:2px}
    h1 {font-size:26px; margin-top:10px}
    p {color:#ccc; line-height:1.6; font-size:16px; margin:20px auto}
    .code {font-size:26px; color:#8eff9b; background:#0d140e; border-radius:10px; padding:16px}
    button {font:inherit; min-height:48px; padding-inline:20px}
    button:focus {outline:2px solid #efcf82; outline-offset:4px}
  `]
})
export class RemoteExtras {
  private readonly remote = inject(RemoteService);
  private readonly custom = inject(CustomPlaylistService);
  private readonly queue = inject(QueueService);
  private readonly setup = viewChild.required<ElementRef<HTMLDialogElement>>('setup');
  private sequence = 0;
  private saveToken?: symbol;
  private feedbackTimer?: number;
  private searchTitle = '';

  constructor() {
    this.remote.commands.pipe(takeUntilDestroyed()).subscribe(({action, value}) => {
      const state = this.remote.state();
      if (!this.remote.online() || state.off || this.remote.pairingOpen()) return;
      if (action === 'setup' && state.device === 'tv' && state.setupAvailable && !state.notice) {
        this.setup().nativeElement.showModal();
        this.remote.update({notice: 'setup'});
      }
      if (action === 'lyrics' && state.title && !state.lyrics) {
        this.searchTitle = state.title;
        const link = new URL('https://genius.com/search');
        link.searchParams.set('q', state.title);
        // The phone can build the search locally for exceptionally long titles.
        if (link.href.length <= 2048) this.remote.update({lyrics: link.href});
      }
      if (state.mode !== 'remote' && state.mode !== 'intro') return;
      if (action === 'mixRead' && isMixChannel(value)) this.reply(action, value);
      if (action === 'mixSave') {
        const mix = parseMix(value);
        if (!mix) return this.feedback('Invalid playlist or channel.');
        void this.save(mix);
      }
    });
    effect(() => {
      const {title, lyrics, off, mode, mix} = this.remote.state();
      if (lyrics?.startsWith('https://genius.com/search?') && title !== this.searchTitle) {
        this.remote.update({lyrics: ''});
      }
      if (off || !this.remote.online() || this.remote.pairingOpen()) {
        this.setup().nativeElement.close();
        this.saveToken = undefined;
        if (mix) this.remote.update({mix: ''});
      }
      if (mode === 'party' || mode === 'lobby') this.saveToken = undefined;
    });
  }

  @HostListener('document:keydown', ['$event'])
  key(event: KeyboardEvent): void {
    const dialog = this.setup().nativeElement;
    if (!dialog.open) return;
    event.stopPropagation();
    if (isBackKey(event) || event.key === 'Enter') {
      event.preventDefault();
      dialog.close();
    }
  }

  clearSetup(): void {
    if (this.remote.state().notice === 'setup') this.remote.update({notice: ''});
  }

  private reply(action: MixReply['action'], channel: Channel, error?: string): void {
    const items = this.custom.getForChannel(channel);
    const reply: MixReply = {
      // Even two identical reads must produce distinct patches for the handset.
      sequence: ++this.sequence, action, channel, error,
      playlists: items.map(item => item.id),
      names: items.map(item => item.name.slice(0, 80))
    };
    const mix = JSON.stringify(reply);
    if (!parseMix(mix)) return this.feedback('Unable to read playlists on this TV.');
    this.remote.update({mix});
  }

  private async save({channel, playlists}: Mix): Promise<void> {
    if (this.saveToken) return this.reply('mixSave', channel, 'Another save is in progress. Try again.');
    // A new pairing or power cycle invalidates outstanding validation requests.
    const token = this.saveToken = Symbol();
    try {
      const before = this.custom.getAll()[channel];
      const items = await Promise.all(playlists.map(async id => {
        const existing = before?.find(item => item.id === id);
        if (existing) return existing;
        const check = await this.custom.validatePlaylist(id, 15000);
        if (!check.isValid || check.videoCount === 0) return null;
        return {id, name: check.playlistName || id};
      }));
      const {mode, off} = this.remote.state();
      if (token !== this.saveToken || !this.remote.online() || this.remote.pairingOpen() || off ||
          (mode !== 'remote' && mode !== 'intro')) return;
      const invalid = items.indexOf(null);
      if (invalid >= 0) {
        return this.reply('mixSave', channel,
          `Could not verify playlist ${invalid + 1}. Check that it is public and has videos.`);
      }
      if (before !== this.custom.getAll()[channel]) {
        return this.reply('mixSave', channel, 'The TV mix changed. Reopen Mix Master and try again.');
      }
      if (!this.custom.replaceForChannel(channel, items.filter(item => item !== null))) {
        return this.reply('mixSave', channel, 'Could not save playlists to TV storage.');
      }
      this.reply('mixSave', channel);
      this.feedback('Mix saved for this TV.');
      if (this.queue.currentChannel() === channel) {
        void this.queue.switchChannel(channel).catch(() => this.feedback('Mix saved. Tune in again to reload.'));
      }
    } catch {
      if (token === this.saveToken) this.reply('mixSave', channel, 'Could not save this mix. Please try again.');
    } finally {
      if (token === this.saveToken) this.saveToken = undefined;
    }
  }

  private feedback(message: string): void {
    clearTimeout(this.feedbackTimer);
    this.remote.update({feedback: message});
    this.feedbackTimer = window.setTimeout(() => this.remote.update({feedback: ''}), 3000);
  }

  ngOnDestroy(): void {
    this.saveToken = undefined;
    clearTimeout(this.feedbackTimer);
  }
}
