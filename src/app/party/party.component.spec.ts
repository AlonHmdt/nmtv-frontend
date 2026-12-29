import { provideZonelessChangeDetection, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { Subject } from 'rxjs';
import { RemoteAction, RemoteCommand } from '../remote/protocol';
import { RemoteService } from '../remote/remote.service';
import { PlaybackRemoteService } from '../remote/playback-remote.service';
import { QueueService } from '../services/queue.service';
import { PartyComponent } from './party.component';
import { PartyPlayer } from './party-player';
import { RoomState } from './party-api';

describe('Party host remote', () => {
  let fixture: ComponentFixture<PartyComponent>;
  let party: PartyComponent;
  let phone: RemoteService;
  let commands: Subject<RemoteCommand>;
  let navigate: jasmine.Spy;
  let fetchSpy: jasmine.Spy;
  const room: RoomState = {
    code: 'ABC234', version: 1, phase: 'lobby', play: 1, round: 0, guests: 2, members: 3,
    now: {title: ''}, options: [], shaken: false, vote: null, result: null, voteVersion: 0,
    deadline: null,
  };
  const invite = {url: 'https://nmtv.online/party#ABC234', qr: 'data:image/png;base64,abc'};
  const send = (action: RemoteAction) => commands.next({action});

  beforeEach(() => {
    sessionStorage.removeItem('party.host');
    commands = new Subject<RemoteCommand>();
    navigate = jasmine.createSpy('navigateByUrl').and.resolveTo(true);
    fetchSpy = spyOn(window, 'fetch').and.callFake(async url => {
      const response = String(url).endsWith('/rooms') ? {state: room, token: 'host-secret'}
        : String(url).endsWith('/invite') ? invite : {closed: true};
      return {ok: true, json: async () => response} as Response;
    });
  });

  function create(host = true) {
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        {provide: Router, useValue: {navigateByUrl: navigate}},
        {provide: ActivatedRoute, useValue: {snapshot: {data: {host}}}},
        {provide: QueueService, useValue: {oldTVEnabled: signal(false)}},
        {provide: RemoteService, useFactory: () => Object.assign(new RemoteService(), {commands})},
      ],
    }).overrideComponent(PartyComponent, {set: {
      imports: [], template: '<div #screen></div><canvas #snow></canvas>',
    }});
    phone = TestBed.inject(RemoteService);
    phone.paired.set(true);
    phone.update({channel: 'rock', off: false});
    fixture = TestBed.createComponent(PartyComponent);
    party = fixture.componentInstance;
    fixture.detectChanges();
  }

  afterEach(() => {
    sessionStorage.removeItem('party.host');
  });

  it('shows the current vote total and distinguishes a draw from an empty ballot', () => {
    create();
    party.state.set(room);
    expect(party.voteLabel()).toBe('');
    for (const [voteCount, label] of ['PICK THE NEXT CLIP!', '1 VOTE IN', '2 VOTES IN'].entries()) {
      party.state.set({...room, phase: 'open', voteCount});
      expect(party.voteLabel()).toBe(label);
    }
    const result = {clip: room.now, title: 'A', titles: ['A', 'B'], winner: 0, tied: true, counts: [1, 1]};
    party.state.set({...room, phase: 'locked', result});
    expect(party.voteLabel()).toBe('VOTES ARE IN!');
    party.state.set({...room, phase: 'locked', result: {...result, counts: [0, 0]}});
    expect(party.voteLabel()).toBe('PARTY PICK!');
    party.state.set({...room, phase: 'break', now: {title: 'Break', bumper: true}, result});
    expect(party.voteLabel()).toBe('');
  });

  it('shows the TV ballot before Playing Now for ten seconds each', async () => {
    create();
    await party.enter();
    party['mediaPlay'] = room.play;
    const position = spyOn(PartyPlayer.prototype, 'position');
    const remaining = spyOn(PartyPlayer.prototype, 'remaining');
    const clip: RoomState = {...room, phase: 'open', options: ['A', 'B']};
    for (const [time, caption] of [
      [9.9, null], [10, 'choices'], [19.9, 'choices'], [20, 'now'], [29.9, 'now'],
      [30, null], [130, 'now'],
    ] as const) {
      position.and.returnValue(time);
      remaining.and.returnValue(180 - time);
      party['apply'](clip);
      expect(party.caption()).withContext('time ' + time).toBe(caption);
      expect(party.afterBallot()).toBe(time >= 20 && time < 30);
    }
    position.and.returnValue(10);
    remaining.and.returnValue(170);
    party['apply']({...clip, phase: 'linear', options: []});
    expect(party.caption()).toBe('now');
  });

  it('shares the host caption preference between menu, phone and player', async () => {
    create();
    await party.enter();
    const captions = spyOn(PartyPlayer.prototype, 'setCaptions');
    send('partyCaptions');
    fixture.detectChanges();
    expect(party.captionsEnabled()).toBeTrue();
    expect(phone.state().partyCaptions).toBeTrue();
    party.control('partyCaptions');
    fixture.detectChanges();
    expect(phone.state().partyCaptions).toBeFalse();
    expect(captions.calls.allArgs()).toEqual([[true], [false]]);
  });

  it('counts one connected phone even across host reconnects, and never counts the TV', () => {
    create();
    party.state.set({...room, guests: 0, participants: 1});
    expect(party.participants()).toBe(0);
    phone.online.set(true);
    fixture.detectChanges();
    expect(phone.state().participants).toBe(1);
    party.state.set({...room, guests: 3, participants: 4});
    fixture.detectChanges();
    expect(phone.state().participants).toBe(4);
    phone.online.set(false);
    expect(party.participants()).toBe(3);
    phone.online.set(true);
    expect(party.participants()).toBe(4);
  });

  it('keeps the ballot and tells the phone when there is no fresh pair', async () => {
    create();
    await party.enter();
    phone.online.set(true);
    const current: RoomState = {...room, phase:'open', options:['A','B'], vote:0, voteCount:1};
    party.state.set(current);
    fixture.detectChanges();
    fetchSpy.and.callFake(async (url: string) => url.endsWith('/event')
      ? {ok:false, status:409, json:async () => ({error:'No fresh pair available'})}
      : {ok:true, json:async () => current});
    send('partyShuffle');
    await party['events'];
    expect(phone.state().feedback).toBe('No fresh pair available');
    expect(party.state()?.options).toEqual(['A','B']);
    expect(party.state()?.vote).toBe(0);
    expect(party.notice()).toBe('');
  });

  it('mirrors guest and ballot changes without sending credentials or QR bytes', async () => {
    create();
    await party.enter();
    fixture.detectChanges();
    expect(phone.state()).toEqual(jasmine.objectContaining({
      mode: 'lobby', participants: 2, roomCode: room.code, invite: invite.url, shuffled: true,
    }));
    expect(JSON.stringify(phone.state())).not.toMatch(/host-secret|data:image/);
    const event = spyOn(party, 'sendEvent');
    send('partyStart');
    send('partyShuffle');
    expect(event).toHaveBeenCalledOnceWith('begin');
    event.calls.reset();
    party.state.set({...room, phase: 'open', now: {id: 'videoAAAAAA', title: 'Song'},
      guests: 4, options: ['A', 'B'], songInfo: {genius: {id: 2, url: 'https://genius.com/Song-lyrics'}}});
    fixture.detectChanges();
    expect(phone.state()).toEqual(jasmine.objectContaining({
      mode: 'party', participants: 4, videoId: 'videoAAAAAA', title: 'Song', options: ['A', 'B'],
      shuffled: false, lyrics: 'https://genius.com/Song-lyrics',
    }));
    send('partyStart');
    send('partyShuffle');
    party.state.update(state => ({...state!, shaken: true}));
    fixture.detectChanges();
    send('partyShuffle');
    expect(event).toHaveBeenCalledOnceWith('shake', room.play, undefined, true);
    expect(phone.state().shuffled).toBeTrue();
    party.state.set({...room, phase: 'paused', options: ['C', 'D']});
    fixture.detectChanges();
    expect(phone.state().shuffled).toBeTrue();
    expect(phone.state().lyrics).toBe('');
    fixture.destroy();
    expect(phone.state()).toEqual(jasmine.objectContaining({
      mode: 'remote', channel: 'rock', invite: '', roomCode: '', participants: 0, options: [],
    }));
    send('mute');
    expect(party.muted()).toBeFalse();
  });

  it('mirrors local and phone audio, and only dismisses prompts on verified playback', async () => {
    create();
    await party.enter();
    const playback = TestBed.inject(PlaybackRemoteService);
    const audio = spyOn(PartyPlayer.prototype, 'playbackState')
      .and.returnValue({playing: true, stalled: false, muted: true, volume: 95});
    spyOn(PartyPlayer.prototype, 'resume').and.returnValue(true);
    jasmine.clock().install();
    try {
      phone.online.set(true);
      fixture.detectChanges();
      send('mute');
      fixture.detectChanges();
      expect(phone.state().muted).toBeTrue();
      send('volumeDown');
      fixture.detectChanges();
      expect(phone.state().volume).toBe(95);
      jasmine.clock().tick(900);
      expect(playback.notice()).toBe('');
      jasmine.clock().tick(1200);
      expect(playback.notice()).toBe('sound');
      party.resume('sound');
      expect(playback.notice()).toBe('sound');
      audio.and.returnValue({playing: true, stalled: false, muted: false, volume: 95});
      jasmine.clock().tick(900);
      expect(playback.notice()).toBe('');
      party.toggleMute();
      fixture.detectChanges();
      expect(phone.state().muted).toBeTrue();
      fixture.destroy();
      expect(playback.notice()).toBe('');
    } finally {
      jasmine.clock().uninstall();
    }
  });

  it('rechecks the host after a panel closes and ignores delayed sound and buffering', async () => {
    create();
    await party.enter();
    const playback = TestBed.inject(PlaybackRemoteService);
    const audio = spyOn(PartyPlayer.prototype, 'playbackState')
      .and.returnValue({playing:true, stalled:false, muted:true, volume:80});
    const retry = spyOn(PartyPlayer.prototype, 'resume').and.returnValue(true);
    jasmine.clock().install();
    try {
      phone.online.set(true);
      fixture.detectChanges();
      party.adjustVolume(-5);
      jasmine.clock().tick(900);
      audio.and.returnValue({playing:true, stalled:false, muted:false, volume:80});
      jasmine.clock().tick(1300);
      expect(playback.notice()).toBe('');
      audio.and.returnValue({playing:false, stalled:false, muted:false, volume:80});
      party.guestVisibilityChanged();
      jasmine.clock().tick(4000);
      expect(retry).not.toHaveBeenCalled();
      audio.and.returnValue({playing:false, stalled:true, muted:false, volume:80});
      party.panel.set('invite');
      fixture.detectChanges();
      party.guestVisibilityChanged();
      jasmine.clock().tick(4000);
      expect(playback.notice()).toBe('');
      expect(retry).not.toHaveBeenCalled();
      party.panel.set(null);
      fixture.detectChanges();
      party.guestVisibilityChanged();
      jasmine.clock().tick(1000);
      expect(retry).toHaveBeenCalledTimes(1);
      audio.and.returnValue({playing:true, stalled:false, muted:false, volume:80});
      jasmine.clock().tick(3000);
      expect(playback.notice()).toBe('');
    } finally { jasmine.clock().uninstall(); }
  });

  it('starts both cached replacements before the server replies and never reloads an acknowledged clip', async () => {
    create();
    await party.enter();
    const load = spyOn(PartyPlayer.prototype, 'load').and.resolveTo();
    const ids = ['videoAAAAAA', 'videoBBBBBB', 'videoCCCCCC'];
    const snapshot = (play: number): RoomState => ({
      ...room, phase: 'loading', play, version: play + 1,
      now: {id: ids[play - 1], title: 'Song ' + play}, backupIds: ids.slice(play),
    });
    const reports: string[] = [];
    fetchSpy.and.callFake(async (_url, init) => {
      const {play, action} = JSON.parse(init.body);
      reports.push(action + play);
      const state = action === 'error' ? snapshot(play + 1) : {...snapshot(play), phase: 'open'};
      return {ok: true, json: async () => state};
    });
    party['apply'](snapshot(1));
    party['player']['report']('error', 1);
    party['apply'](snapshot(1)); // stale poll
    party['player']['report']('error', 2);
    expect(load.calls.allArgs().map(args => args[1])).toEqual(ids);
    expect(party.state()?.play).toBe(1);
    party['player']['report']('playing', 3, 180);
    await party['events'];
    expect(reports).toEqual(['error1', 'error2', 'playing3']);
    expect(party.state()?.now.id).toBe(ids[2]);
    expect(load).toHaveBeenCalledTimes(3);
  });

  it('uses the server choice if another host action superseded the cached clip', async () => {
    create();
    await party.enter();
    const load = spyOn(PartyPlayer.prototype, 'load').and.resolveTo();
    const state: RoomState = {...room, phase: 'loading', now: {id: 'videoAAAAAA', title: 'A'},
      backupIds: ['videoBBBBBB']};
    party['apply'](state);
    fetchSpy.and.resolveTo({ok: true, json: async () => ({
      ...state, play: 2, version: 2, now: {id: 'videoCCCCCC', title: 'C'},
    })});
    party['player']['report']('error', 1);
    party['player']['report']('playing', 2, 180);
    await party['events'];
    expect(load.calls.allArgs().map(args => args[1])).toEqual(['videoAAAAAA', 'videoBBBBBB', 'videoCCCCCC']);
    expect(party.state()?.now.id).toBe('videoCCCCCC');
  });

  it('applies lobby volume at startup and waits for a real PLAYING event after autoplay is blocked', async () => {
    create();
    await party.enter();
    send('volumeDown');
    const win = window as Window & {YT?: unknown};
    const previous = win.YT;
    const clip = {id: 'videoAAAAAA', title: 'Song'};
    const target = {
      playVideo: jasmine.createSpy(), setVolume: jasmine.createSpy(), unMute: jasmine.createSpy(),
      getPlayerState: () => 2, isMuted: () => false, getVolume: () => 95,
      getVideoData: () => ({video_id: clip.id}), getDuration: () => 180, getCurrentTime: () => 0,
      destroy: jasmine.createSpy(),
    };
    type Events = Record<string, (event: {target: typeof target; data?: number}) => void>;
    let events!: Events;
    win.YT = {Player: function (_slot: HTMLElement, options: {events: Events}) {
      events = options.events;
      return target;
    }};
    try {
      const state = {...room, phase: 'loading', now: clip};
      fetchSpy.and.resolveTo({ok: true, json: async () => state});
      send('partyStart');
      await new Promise(resolve => setTimeout(resolve));
      jasmine.clock().install();
      phone.online.set(true);
      fixture.detectChanges();
      events['onReady']({target});
      expect(target.setVolume).toHaveBeenCalledWith(95);
      events['onAutoplayBlocked']({target});
      jasmine.clock().tick(900);
      expect(phone.state().notice).not.toBe('play');
      jasmine.clock().tick(2200);
      fixture.detectChanges();
      expect(phone.state().notice).toBe('play');
      party.resume('play');
      expect(target.playVideo).toHaveBeenCalledTimes(3);
      expect(phone.state().notice).toBe('play');
      events['onStateChange']({target, data: 1});
      expect(phone.state().notice).toBe('');
      expect(party.playbackRecovery()).toBeFalse();
    } finally {
      jasmine.clock().uninstall();
      if (previous === undefined) delete win.YT;
      else win.YT = previous;
    }
  });

  for (const action of ['partyEnd', 'powerOff', 'watch'] as const) {
    it(action + ' closes the room once without a second TV confirmation', async () => {
      create();
      await party.enter();
      const showPanel = spyOn(party, 'openPanel').and.callThrough();
      send(action);
      await new Promise(resolve => setTimeout(resolve));
      expect(fetchSpy.calls.allArgs().filter(args => args[1]?.method === 'DELETE').length).toBe(1);
      expect(navigate).toHaveBeenCalledOnceWith('/', {state: {partyResume: action === 'partyEnd'}});
      expect(party.canLeave()).toBeTrue();
      expect(showPanel).not.toHaveBeenCalled();
      expect(phone.paired()).toBe(action !== 'watch');
    });
  }

  it('stays in the room when closing fails and keeps the TV guard for local navigation', async () => {
    create();
    await party.enter();
    fetchSpy.and.resolveTo({ok: false, status: 503, json: async () => ({error: 'Please retry'})});
    send('partyEnd');
    await new Promise(resolve => setTimeout(resolve));
    expect(navigate).not.toHaveBeenCalled();
    expect(party.notice()).toBe('Please retry');
    const decision = party.canLeave();
    expect(party.panel()).toBe('exit');
    await party.confirmExit(false);
    expect(await decision).toBeFalse();
  });

  it('never installs host controls or publishes room data for a guest', () => {
    create(false);
    party.state.set(room);
    fixture.detectChanges();
    send('mute');
    send('partyEnd');
    expect(party.muted()).toBeFalse();
    expect(navigate).not.toHaveBeenCalled();
    expect(phone.state().roomCode).toBeUndefined();
  });

  for (const host of [false, true]) {
    it(`reports a ${host ? 'host' : 'guest'} heartbeat on a successful room poll every three minutes`, async () => {
      create(host);
      party['session'] = {code: room.code, token: 'test-token'};
      const previous = window.umami;
      const track = jasmine.createSpy('track');
      window.umami = {track};
      const clock = spyOn(performance, 'now').and.returnValue(0);
      spyOnProperty(navigator, 'onLine').and.returnValue(true);
      const response = {ok: true, json: async () => room};
      fetchSpy.and.resolveTo(response);
      try {
        await party['poll']();
        clock.and.returnValue(179_999);
        await party['poll']();
        expect(track).not.toHaveBeenCalled();

        clock.and.returnValue(180_000);
        fetchSpy.and.resolveTo({ok: false, status: 503, json: async () => ({})});
        await party['poll']();
        expect(track).not.toHaveBeenCalled();

        fetchSpy.and.resolveTo(response);
        await party['poll']();
        await party['poll']();
        expect(track).toHaveBeenCalledOnceWith(host ? 'Party Host Heartbeat' : 'Party Guest Heartbeat');
      } finally {
        window.umami = previous;
      }
    });
  }
});
