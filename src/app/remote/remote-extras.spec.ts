import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import { Channel } from '../models/video.model';
import { CustomPlaylistService } from '../services/custom-playlist.service';
import { QueueService } from '../services/queue.service';
import { parseMix, parseReply } from './mix-data';
import { RemoteCommand, RemoteState } from './protocol';
import { RemoteExtras } from './remote-extras';
import { RemoteMix } from './remote-mix';
import { RemoteService } from './remote.service';

describe('Remote extras', () => {
  const key = 'nmtv_custom_playlists';
  const existing = 'PL000000000000';
  const added = 'PL111111111111';
  const commands = new Subject<RemoteCommand>();
  const state = signal<RemoteState>({});
  const online = signal(true);
  const update = (patch: RemoteState) => state.update(current => ({ ...current, ...patch }));
  const reload = jasmine.createSpy('switchChannel').and.resolveTo();
  let previous: string | null;
  let tv: ComponentFixture<RemoteExtras>;
  let phone: ComponentFixture<RemoteMix>;
  let store: CustomPlaylistService;
  let http: HttpTestingController;

  beforeEach(() => {
    previous = localStorage.getItem(key);
    localStorage.setItem(key, JSON.stringify({rock: [{id: existing, name: 'First playlist'}]}));
    state.set({channel: 'rock', mode: 'remote', off: false, device: 'tv', setupAvailable: true});
    online.set(true);
    reload.calls.reset();
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting(),
        { provide: QueueService, useValue: {currentChannel: () => Channel.ROCK, switchChannel: reload} },
        { provide: RemoteService, useValue: {
          online, commands, state, update, pairingOpen: signal(false),
          send: (action: RemoteCommand['action'], value?: string) => commands.next({action, value})
        }}
      ]
    });
    store = TestBed.inject(CustomPlaylistService);
    http = TestBed.inject(HttpTestingController);
    tv = TestBed.createComponent(RemoteExtras);
    tv.detectChanges();
    phone = TestBed.createComponent(RemoteMix);
    phone.detectChanges();
  });

  afterEach(() => {
    if (previous === null) localStorage.removeItem(key);
    else localStorage.setItem(key, previous);
    http.verify();
  });

  function addPlaylist(): void {
    const panel = phone.componentInstance;
    panel.url.set('https://music.youtube.com/watch?v=song&list=' + added);
    panel.add();
  }

  async function settle(): Promise<void> {
    await new Promise(resolve => setTimeout(resolve));
    phone.detectChanges();
  }

  it('rejects invalid channels, duplicate IDs and oversized playlists', () => {
    for (const playlists of [[existing, existing], ['../something'], [false], ['x'.repeat(129)],
        Array.from({length: 6}, (_, i) => added + i)]) {
      expect(parseMix(JSON.stringify({channel: 'rock', playlists}))).toBeNull();
    }
    for (const channel of ['special', 'noa', '__proto__']) {
      expect(parseMix(JSON.stringify({channel, playlists: []}))).toBeNull();
    }
    expect(parseMix(' '.repeat(4096) + '{"channel":"rock","playlists":[]}')).toBeNull();
    expect(parseReply('not JSON')).toBeNull();
  });

  it('reads the active TV mix, rejects spoofed links and duplicates, and cancels locally', () => {
    const panel = phone.componentInstance;
    expect(phone.nativeElement.textContent).toContain('First playlist');
    panel.url.set('https://notyoutube.com/playlist?list=' + added);
    panel.add();
    expect(panel.warning()).toContain('YouTube');
    addPlaylist();
    addPlaylist();
    expect(panel.warning()).toContain('already added');
    panel.remove(existing);
    const done = jasmine.createSpy('done');
    panel.done.subscribe(done);
    phone.nativeElement.querySelector('.nmtv-dialog-actions button').click();
    expect(done).toHaveBeenCalledTimes(1);
    expect(store.getPlaylistIds(Channel.ROCK)).toEqual([existing]);
    expect(reload).not.toHaveBeenCalled();
  });

  it('persists multiple channel edits in order, validating only additions and reloading only the current channel', async () => {
    const panel = phone.componentInstance;
    const done = jasmine.createSpy('done');
    panel.done.subscribe(done);
    panel.remove(existing);
    panel.select('live');
    phone.detectChanges();
    addPlaylist();
    panel.select('rock');
    expect(panel.items()).toEqual([]);
    panel.apply();
    await settle();
    expect(done).not.toHaveBeenCalled();
    http.expectOne(req => req.url.endsWith('/validate-playlist/' + added))
      .flush({playlistName: 'New playlist', videoCount: 200});
    await settle();
    expect(done).toHaveBeenCalledTimes(1);
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual({
      rock: [], live: [{id: added, name: 'New playlist'}]
    });
    expect(reload).toHaveBeenCalledOnceWith(Channel.ROCK);
    expect(state().feedback).toContain('saved');
  });

  it('keeps the old mix and shows the failing playlist when a new playlist is private', async () => {
    const panel = phone.componentInstance;
    panel.remove(existing);
    addPlaylist();
    panel.apply();
    http.expectOne(req => req.url.endsWith('/' + added)).flush({}, {status: 404, statusText: 'Private'});
    await settle();
    expect(panel.warning()).toContain('playlist 1');
    expect(panel.items()).toEqual([added]);
    expect(store.getPlaylistIds(Channel.ROCK)).toEqual([existing]);
    expect(reload).not.toHaveBeenCalled();
  });

  it('keeps the current mix when TV storage is unavailable', async () => {
    spyOn(Storage.prototype, 'setItem').and.throwError('Storage blocked');
    phone.componentInstance.remove(existing);
    phone.componentInstance.apply();
    await settle();
    expect(phone.componentInstance.warning()).toContain('storage');
    expect(store.getPlaylistIds(Channel.ROCK)).toEqual([existing]);
    expect(reload).not.toHaveBeenCalled();
  });

  it('ignores late validation after a phone disconnect and reconnect', async () => {
    addPlaylist();
    phone.componentInstance.apply();
    online.set(false);
    tv.detectChanges();
    online.set(true);
    http.expectOne(req => req.url.endsWith('/' + added)).flush({playlistName: 'New', videoCount: 3});
    await settle();
    expect(store.getPlaylistIds(Channel.ROCK)).toEqual([existing]);
    expect(reload).not.toHaveBeenCalled();
  });

  it('limits replies to 4 KB and distinguishes repeated reads', () => {
    store.replaceForChannel(Channel.LIVE, Array.from({length: 5}, (_, i) => ({
      id: 'x'.repeat(127) + i, name: '\u0001'.repeat(500)
    })));
    commands.next({action: 'mixRead', value: 'live'});
    const first = state().mix!;
    expect(new TextEncoder().encode(first).length).toBeLessThanOrEqual(4096);
    expect(parseReply(first)?.playlists.length).toBe(5);
    commands.next({action: 'mixRead', value: 'live'});
    expect(state().mix).not.toEqual(first);
  });

  it('links to Genius search for the current song and preserves a direct party link', () => {
    update({title: 'Band & Friends #1'});
    commands.next({action: 'lyrics'});
    const url = new URL(state().lyrics!);
    expect(url.origin).toBe('https://genius.com');
    expect(url.searchParams.get('q')).toBe(state().title!);
    update({title: 'Next track'});
    tv.detectChanges();
    expect(state().lyrics).toBe('');
    update({mode: 'party', lyrics: 'https://genius.com/Example-lyrics'});
    commands.next({action: 'lyrics'});
    expect(state().lyrics).toBe('https://genius.com/Example-lyrics');
  });

  it('shows setup on a TV browser, supports Back and skips the installed app', async () => {
    // Creating the phone fixture detaches the TV fixture from Karma's document.
    document.body.append(tv.nativeElement);
    const dialog = tv.nativeElement.querySelector('dialog') as HTMLDialogElement;
    commands.next({action: 'setup'});
    expect(dialog.open).toBeTrue();
    expect(state().notice).toBe('setup');
    expect(dialog.textContent).toContain('nmtv.online/apk');
    const closed = new Promise(resolve => dialog.addEventListener('close', resolve, {once: true}));
    document.dispatchEvent(new KeyboardEvent('keydown', {key: 'GoBack'}));
    await closed;
    expect(state().notice).toBe('');
    update({device: 'apk'});
    commands.next({action: 'setup'});
    expect(dialog.open).toBeFalse();
  });
});
