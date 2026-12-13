import { Component, effect, inject, output, signal, untracked } from '@angular/core';
import { Channel, getSettingsChannels } from '../models/video.model';
import { extractPlaylistId } from '../utils/youtube-url.utils';
import { isMixChannel, MixReply, parseReply } from './mix-data';
import { RemoteService } from './remote.service';

@Component({
  selector: 'app-remote-mix',
  template: `
    <h2><i class="bi bi-tools" aria-hidden="true"></i> Mix Master</h2>
    <p>Mix public YouTube playlists into a channel on this TV.</p>
    <label>Channel
      <select #picker [disabled]="pending()" (change)="select(picker.value)">
        @for (ch of channels; track ch.id) {
          <option [selected]="ch.id === channel()" [value]="ch.id">{{ch.icon}} {{ch.name}}</option>
        }
      </select>
    </label>
    @if (items(); as ids) {
      <strong>Your playlists · {{ids.length}} / 5</strong>
      @for (id of ids; track $index) {
        <div class="item">
          <span>{{names.get(id) || id}}</span>
          <button class="retro-button" [disabled]="pending()" [attr.aria-label]="'Remove ' + (names.get(id) || id)"
              (click)="remove(id)">×</button>
        </div>
      } @empty { <div class="item">No playlists yet</div> }
      @if (ids.length < 5) {
        <div>
          <input type="url" #field aria-label="YouTube playlist URL" placeholder="Paste YouTube playlist URL"
              [disabled]="pending()" [value]="url()" (input)="url.set(field.value)" (keydown.enter)="add()">
          <button class="retro-button" [disabled]="pending()" (click)="add()">Add</button>
        </div>
      }
    } @else if (!pending()) {
      <button class="retro-button" (click)="select(channel())">Try again</button>
    }
    <small role="status" [class.error]="warning()">{{warning() ||
      (pending() === 'mixRead' ? 'Loading playlists…' : pending() === 'mixSave' ?
        'Checking playlists on your TV…' : 'Up to 100 videos per playlist.')}}</small>
    <div class="actions">
      <button class="retro-button" [disabled]="pending() === 'mixSave'" (click)="done.emit()">Cancel</button>
      <button class="retro-button gold" [disabled]="pending() || !items()" (click)="apply()">Apply changes</button>
    </div>
  `,
  styles: [`
    :host {display:grid; text-align:left; gap:12px; min-width:0; grid-template-columns:100%}
    h2 {text-align:center; color:#efcf82}
    p, small {line-height:1.6; color:#ccc}
    select, input {
      background:#131313; color:white; border:1px solid #505050; border-radius:6px;
      font:inherit; padding:9px; min-width:0; min-height:44px; flex:1
    }
    input {font-size:16px; user-select:text; -webkit-user-select:text}
    input::placeholder {font-size:12px}
    select {display:block; width:100%; margin-top:6px}
    div {display:flex; gap:6px; align-items:center}
    .item {padding-left:10px; background:#151515; border-radius:6px; justify-content:space-between; min-height:46px}
    span {white-space:nowrap; overflow:hidden; text-overflow:ellipsis}
    button {font:inherit; min-width:44px; min-height:44px; padding-inline:10px; cursor:pointer}
    button:disabled {opacity:.55}
    button:focus-visible {outline:2px solid #8eff97}
    .item button {font-size:20px}
    .actions {justify-content:space-between; font-size:12px; text-transform:uppercase}
    .gold {color:#eed38c; border:1px solid #796338}
    .error {color:#ffb5a7}
  `]
})
export class RemoteMix {
  private readonly remote = inject(RemoteService);
  readonly done = output<void>();
  readonly channels = getSettingsChannels();
  readonly channel = signal(Channel.DECADE_1990S);
  readonly names = new Map<string, string>();
  readonly items = signal<string[] | null>(null);
  readonly url = signal('');
  readonly warning = signal('');
  readonly pending = signal<MixReply['action'] | null>(null);

  private readonly original = new Map<Channel, string[]>();
  private readonly drafts = new Map<Channel, string[]>();
  private lastReply = this.remote.state().mix;
  private timer?: number;

  constructor() {
    const current = this.remote.state().channel;
    this.select(isMixChannel(current) ? current : Channel.DECADE_1990S);
    effect(() => {
      const mix = this.remote.state().mix;
      if (mix === this.lastReply) return;
      this.lastReply = mix;
      const reply = parseReply(mix);
      if (reply) untracked(() => this.receive(reply));
    });
  }

  select(value: string): void {
    if (!isMixChannel(value) || this.pending()) return;
    this.channel.set(value);
    this.warning.set('');
    this.url.set('');
    const cached = this.drafts.get(value) ?? this.original.get(value);
    this.items.set(cached ?? null);
    if (!cached) this.request('mixRead', value);
  }

  add(): void {
    const items = this.items();
    if (!items || items.length >= 5 || this.pending()) return;
    const url = this.url().trim();
    const id = extractPlaylistId(url);
    if (!id || id.length > 128 || !/^https?:\/\/(?:[\w-]+\.)*youtube\.com\//i.test(url)) {
      return this.warning.set('Paste a YouTube link with a playlist ID.');
    }
    if (items.includes(id)) return this.warning.set('Playlist already added.');
    this.update([...items, id]);
    this.url.set('');
  }

  remove(id: string): void {
    const items = this.items();
    if (items && !this.pending()) this.update(items.filter(item => item !== id));
  }

  private update(ids: string[]): void {
    this.items.set(ids);
    this.warning.set('');
    if (this.original.get(this.channel())?.join(',') === ids.join(',')) this.drafts.delete(this.channel());
    else this.drafts.set(this.channel(), ids);
  }

  apply(): void {
    if (this.pending() || !this.items()) return;
    if (this.url().trim()) return this.warning.set('Tap Add or clear the link before applying.');
    // The TV publishes a single mix at a time. Wait for each save to be acknowledged.
    const next = this.drafts.entries().next().value;
    if (!next) return this.done.emit();
    const [channel, playlists] = next;
    this.select(channel);
    this.request('mixSave', JSON.stringify({channel, playlists}));
  }

  private request(action: MixReply['action'], value: string): void {
    this.pending.set(action);
    this.timer = window.setTimeout(() => {
      this.pending.set(null);
      this.warning.set('No reply from your TV. Please try again.');
    }, 20000);
    this.remote.send(action, value);
  }

  private receive(reply: MixReply): void {
    if (reply.channel !== this.channel() || reply.action !== this.pending()) return;
    clearTimeout(this.timer);
    this.pending.set(null);
    if (reply.error) return this.warning.set(reply.error);
    reply.playlists.forEach((id, i) => this.names.set(id, reply.names[i] || id));
    this.original.set(reply.channel, reply.playlists);
    this.items.set(reply.playlists);
    if (reply.action === 'mixSave') {
      this.drafts.delete(reply.channel);
      this.apply();
    }
  }

  ngOnDestroy(): void {
    clearTimeout(this.timer);
  }
}
