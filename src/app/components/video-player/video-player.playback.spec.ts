import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Channel, VideoItem } from '../../models/video.model';
import { CustomPlaylistService } from '../../services/custom-playlist.service';
import { EasterEggService } from '../../services/easter-egg.service';
import { HelpersService } from '../../services/helpers.service';
import { QueueService } from '../../services/queue.service';
import { VideoPlayerControlService } from '../../services/video-player-control.service';
import { YoutubeService } from '../../services/youtube.service';
import { RemoteService } from '../../remote/remote.service';
import { PlaybackRemoteService } from '../../remote/playback-remote.service';
import { PlaybackNoticeComponent } from './playback-notice.component';
import { RemoteCommand } from '../../remote/protocol';
import { Subject } from 'rxjs';
import { VideoPlayerComponent } from './video-player.component';

/** YouTube IFrame API player states */
const STATE = { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 };

/**
 * Covers playback robustness on slow devices (Android TV): startup nudges, captions and errors.
 * The component is created without rendering; a fake player stands in for the YouTube IFrame API.
 */
describe('VideoPlayerComponent - playback on slow devices', () => {
  let component: any;
  let currentVideo: ReturnType<typeof signal<VideoItem | undefined>>;
  let queueService: { removeVideoLocally: jasmine.Spy; markVideoAsUnavailable: jasmine.Spy };
  let hadYT: boolean;
  let previousYT: unknown;

  function fakePlayer(state: number) {
    return {
      getPlayerState: jasmine.createSpy('getPlayerState').and.returnValue(state),
      playVideo: jasmine.createSpy('playVideo'),
      loadVideoById: jasmine.createSpy('loadVideoById'),
      destroy: jasmine.createSpy('destroy')
    };
  }

  beforeAll(() => {
    hadYT = 'YT' in window;
    previousYT = (window as any).YT;
    (window as any).YT = { PlayerState: STATE };
  });

  afterAll(() => {
    if (hadYT) {
      (window as any).YT = previousYT;
    } else {
      delete (window as any).YT;
    }
  });

  beforeEach(() => {
    currentVideo = signal<VideoItem | undefined>({ id: 'videoAAAAAA', artist: 'Blur', song: 'Song 2' });
    queueService = {
      removeVideoLocally: jasmine.createSpy('removeVideoLocally'),
      markVideoAsUnavailable: jasmine.createSpy('markVideoAsUnavailable')
    };

    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        {
          provide: QueueService,
          useValue: {
            ...queueService,
            currentVideo,
            upcomingVideo: signal(undefined),
            currentChannel: signal(Channel.ROCK),
            currentPlaylistLabel: signal(''),
            oldTVEnabled: signal(false),
            getRestoredState: () => signal(null)
          }
        },
        { provide: YoutubeService, useValue: { specialEventData: signal(null) } },
        { provide: EasterEggService, useValue: { isUnlocked: signal(false) } },
        { provide: CustomPlaylistService, useValue: { getPlaylistIds: () => [] } }
      ]
    });

    component = TestBed.runInInjectionContext(() => new VideoPlayerComponent());
    jasmine.clock().install();
  });

  afterEach(() => {
    jasmine.clock().uninstall();
    component.ngOnDestroy();
  });

  it('starts immediately then coalesces fast switches with two seconds of static from the last key', () => {
    const sound = spyOn(TestBed.inject(HelpersService), 'playStaticSound');
    const load = component.queueService.switchChannel = jasmine.createSpy().and.resolveTo();
    spyOn(performance, 'now').and.returnValues(1000, 1100);
    component.showChannelSwitchStatic.set(false);
    component.initiateChannelSwitch();
    component.scheduleChannelLoad(Channel.DECADE_1990S);
    jasmine.clock().tick(100);
    component.initiateChannelSwitch();
    component.scheduleChannelLoad(Channel.ROCK);
    expect(load.calls.allArgs()).toEqual([[Channel.DECADE_1990S, 0], [Channel.ROCK, 200]]);
    expect(sound).toHaveBeenCalledTimes(1);
    jasmine.clock().tick(1999);
    expect(component.minStaticTimePassed()).toBeFalse();
    jasmine.clock().tick(1);
    expect(component.minStaticTimePassed()).toBeTrue();
  });

  it('keeps the two-second power-on static without playing a second sound', () => {
    const sound = spyOn(TestBed.inject(HelpersService), 'playStaticSound');
    component.staticCanvas = { nativeElement: document.createElement('canvas') };
    component.ngAfterViewInit();
    component.apiReady.set(true);
    component.isVideoPlaying.set(true);
    jasmine.clock().tick(1999);
    TestBed.tick();
    expect(component.showChannelSwitchStatic()).toBeTrue();
    jasmine.clock().tick(1);
    TestBed.tick();
    expect(component.showChannelSwitchStatic()).toBeFalse();
    expect(sound).not.toHaveBeenCalled();
  });

  it('recovers in place and skips a sustained freeze locally, without marking the song unavailable', () => {
    const player = { ...fakePlayer(STATE.PLAYING), getCurrentTime: () => 72 };
    component.player = player;
    component.apiReady.set(true);
    component.playedCurrent = true;
    component.showChannelSwitchStatic.set(false);
    const time = spyOn(performance, 'now');
    spyOnProperty(document, 'hidden').and.returnValue(false);
    const online = spyOnProperty(navigator, 'onLine').and.returnValue(false);
    const control = TestBed.inject(VideoPlayerControlService);
    const tick = (start: number) => {
      for (let i = 0; i <= 50; i += 2) {
        time.and.returnValue(start + i * 1000);
        component.monitorPlayback();
      }
    };
    tick(0);
    online.and.returnValue(true);
    control.pauseVideo();
    tick(52000);
    expect(player.playVideo).not.toHaveBeenCalled();
    expect(player.loadVideoById).not.toHaveBeenCalled();
    control.resumeVideo();
    tick(104000);
    expect(player.playVideo).toHaveBeenCalledTimes(1);
    expect(player.loadVideoById).toHaveBeenCalledOnceWith({ videoId: 'videoAAAAAA', startSeconds: 72 });
    expect(queueService.removeVideoLocally).toHaveBeenCalledOnceWith('videoAAAAAA');
    expect(queueService.markVideoAsUnavailable).not.toHaveBeenCalled();
  });

  it('stops endless snow while retrying an empty channel and resumes on reconnect', () => {
    currentVideo.set(undefined);
    const refill = jasmine.createSpy().and.resolveTo();
    component.queueService.refillIfEmpty = refill;
    const time = spyOn(performance, 'now').and.returnValue(0);
    spyOnProperty(document, 'hidden').and.returnValue(false);
    const online = spyOnProperty(navigator, 'onLine').and.returnValue(false);
    component.monitorPlayback();
    time.and.returnValue(8000);
    component.monitorPlayback();
    expect(component.reconnecting()).toBeTrue();
    expect(refill).not.toHaveBeenCalled();
    spyOn(component, 'loadYouTubeAPI');
    online.and.returnValue(true);
    component.onConnectionChange();
    expect(refill).toHaveBeenCalledTimes(1);
    expect(component.loadYouTubeAPI).toHaveBeenCalledTimes(1);
  });

  it('reports a heartbeat every three minutes across clips and only during playback', () => {
    const previous = window.umami;
    const track = jasmine.createSpy('track');
    window.umami = { track };
    try {
      const time = spyOn(performance, 'now').and.returnValue(0);
      spyOnProperty(navigator, 'onLine').and.returnValue(true);
      const player = {
        ...fakePlayer(STATE.PLAYING),
        getVideoData: () => ({ video_id: currentVideo()?.id }),
        getCurrentTime: () => 42,
        getDuration: () => 180
      };
      component.player = player;
      component.queueService.updatePlaybackPosition = jasmine.createSpy();
      component.updatePlaybackPosition();

      currentVideo.set({ id: 'videoBBBBBB' });
      time.and.returnValue(179_999);
      component.updatePlaybackPosition();
      expect(track).not.toHaveBeenCalled();

      time.and.returnValue(180_000);
      player.getPlayerState.and.returnValue(STATE.BUFFERING);
      component.updatePlaybackPosition();
      player.getPlayerState.and.returnValue(STATE.PAUSED);
      component.updatePlaybackPosition();
      expect(track).not.toHaveBeenCalled();

      player.getPlayerState.and.returnValue(STATE.PLAYING);
      component.updatePlaybackPosition();
      component.updatePlaybackPosition();
      expect(track).toHaveBeenCalledOnceWith('Playback Heartbeat');

      time.and.returnValue(360_000);
      component.updatePlaybackPosition();
      expect(track).toHaveBeenCalledTimes(2);
    } finally {
      window.umami = previous;
    }
  });

  describe('starting playback', () => {
    it('keeps nudging a slow start with play, and never reloads the clip', () => {
      const player = fakePlayer(STATE.UNSTARTED);

      component.startPlaybackWithRetries(player);
      jasmine.clock().tick(10000);

      // Once right away, then once per nudge
      expect(player.playVideo).toHaveBeenCalledTimes(1 + component.PLAYBACK_NUDGE_DELAYS_MS.length);
      expect(player.loadVideoById).not.toHaveBeenCalled();
    });

    it('leaves a playing or buffering video alone', () => {
      for (const state of [STATE.PLAYING, STATE.BUFFERING]) {
        const player = fakePlayer(state);

        component.startPlaybackWithRetries(player);
        jasmine.clock().tick(10000);

        expect(player.playVideo).withContext(`state ${state}`).toHaveBeenCalledTimes(1);
        expect(player.loadVideoById).not.toHaveBeenCalled();
      }
    });

    it('nudges a cued or paused start', () => {
      for (const state of [STATE.CUED, STATE.PAUSED]) {
        const player = fakePlayer(state);

        component.startPlaybackWithRetries(player);
        jasmine.clock().tick(10000);

        expect(player.playVideo).withContext(`state ${state}`).toHaveBeenCalledTimes(5);
      }
    });

    it('does not fight a deliberate pause (an open modal)', () => {
      TestBed.inject(VideoPlayerControlService).pauseVideo();
      const player = fakePlayer(STATE.PAUSED);

      component.startPlaybackWithRetries(player);
      jasmine.clock().tick(10000);

      expect(player.playVideo).toHaveBeenCalledTimes(1);
    });

    it('stops nudging once the player is gone', () => {
      const player = fakePlayer(STATE.UNSTARTED);

      component.startPlaybackWithRetries(player);
      component.ngOnDestroy();
      jasmine.clock().tick(10000);

      expect(player.playVideo).toHaveBeenCalledTimes(1);
    });

    it('survives a player that is not ready to report its state', () => {
      const player = fakePlayer(STATE.UNSTARTED);
      player.getPlayerState.and.throwError('not ready');

      component.startPlaybackWithRetries(player);

      expect(() => jasmine.clock().tick(10000)).not.toThrow();
    });
  });

  describe('paired phone', () => {
    let remote: RemoteService;
    let playback: PlaybackRemoteService;
    function send(action: RemoteCommand['action'], value?: string) {
      (remote as unknown as { incoming: Subject<RemoteCommand> }).incoming.next({action, value});
    }

    beforeEach(() => {
      remote = TestBed.inject(RemoteService);
      playback = TestBed.inject(PlaybackRemoteService);
      remote.paired.set(true);
      remote.online.set(true);
      remote.update({off: false});
      component.player = {
        ...fakePlayer(STATE.PLAYING),
        mute: jasmine.createSpy('mute'),
        unMute: jasmine.createSpy('unMute'),
        isMuted: jasmine.createSpy('isMuted').and.returnValue(false),
        setVolume: jasmine.createSpy('setVolume')
      };
      component.playerReady = true;
      component.showChannelSwitchStatic.set(false);
      TestBed.tick();
    });

    it('publishes clip and audio state, applies volume steps and follows local VCR changes', () => {
      expect(remote.state()).toEqual(jasmine.objectContaining({
        channel: Channel.ROCK, title: 'Blur - Song 2', videoId: 'videoAAAAAA', volume: 100
      }));
      send('mute');
      TestBed.tick();
      expect(remote.state().muted).toBeTrue();
      send('volumeDown');
      send('vcr');
      TestBed.tick();
      expect(component.player.setVolume).toHaveBeenCalledWith(95);
      expect(component.player.unMute).toHaveBeenCalled();
      expect(remote.state()).toEqual(jasmine.objectContaining({volume: 95, muted: false, vcr: true}));
      component.oldTVEnabled.set(false);
      TestBed.tick();
      expect(remote.state().vcr).toBeFalse();
    });

    it('uses the normal channel path and keeps hidden and disabled channels out', () => {
      const controls = TestBed.inject(VideoPlayerControlService);
      send('tune', Channel.SPECIAL);
      send('tune', Channel.NOA);
      expect(controls.channelSwitchRequest()).toBeNull();
      send('channelDown');
      expect(controls.channelSwitchRequest()?.channel).toBe(Channel.RANDOM);
      send('channelUp');
      expect(controls.channelSwitchRequest()?.channel).toBe(Channel.ROCK);
      send('tune', Channel.LIVE);
      expect(controls.channelSwitchRequest()).toEqual({channel: Channel.LIVE, withEffect: true});
      controls.clearChannelSwitchRequest();
    });

    it('lets a slow channel start recover without flashing a Play prompt', () => {
      component.player.getPlayerState.and.returnValue(STATE.CUED);
      component.checkPlayback();
      jasmine.clock().tick(1400);
      expect(playback.notice()).toBe('');
      expect(component.player.playVideo).toHaveBeenCalled();
      component.player.getPlayerState.and.returnValue(STATE.PLAYING);
      jasmine.clock().tick(4000);
      expect(playback.notice()).toBe('');
    });

    it('ignores autoplay callbacks during channel static and from a previous clip', () => {
      component.player.getPlayerState.and.returnValue(STATE.PAUSED);
      component.player.isMuted.and.returnValue(true);
      component.showChannelSwitchStatic.set(true);
      component.onAutoplayBlocked(component.player);
      expect(playback.notice()).toBe('');
      component.showChannelSwitchStatic.set(false);
      component.player.getVideoData = () => ({video_id: 'previous'});
      component.onAutoplayBlocked(component.player);
      jasmine.clock().tick(5000);
      expect(playback.notice()).toBe('');
    });

    it('does not ask for Enter while buffering or after another channel takes over', () => {
      component.player.getPlayerState.and.returnValue(STATE.UNSTARTED);
      component.checkPlayback();
      jasmine.clock().tick(1000);
      component.player.getPlayerState.and.returnValue(STATE.BUFFERING);
      jasmine.clock().tick(2500);
      expect(playback.notice()).toBe('');
      component.player.getPlayerState.and.returnValue(STATE.PAUSED);
      component.checkPlayback();
      jasmine.clock().tick(1000);
      currentVideo.set({id:'videoBBBBBB', artist:'The Cure', song:'Friday'});
      TestBed.tick();
      jasmine.clock().tick(3000);
      expect(playback.notice()).toBe('');
    });

    it('confirms a sustained pause, then clears the prompt on the next zap', () => {
      component.player.getPlayerState.and.returnValue(STATE.PAUSED);
      component.checkPlayback();
      jasmine.clock().tick(4000);
      expect(playback.notice()).toBe('play');
      spyOn(component, 'updatePlaybackPosition');
      spyOn(component.helpersService, 'playStaticSound');
      component.initiateChannelSwitch();
      expect(playback.notice()).toBe('');
    });

    it('waits for delayed sound and respects an intentional mute', () => {
      component.player.isMuted.and.returnValue(true);
      jasmine.clock().tick(1000);
      component.player.isMuted.and.returnValue(false);
      jasmine.clock().tick(1200);
      expect(playback.notice()).toBe('');
      send('mute');
      component.player.isMuted.and.returnValue(true);
      component.checkPlayback();
      jasmine.clock().tick(3500);
      expect(playback.notice()).toBe('');
      expect(component.isUserMuted()).toBeTrue();
    });

    it('clears a sound prompt when audio recovers without a new player event', () => {
      component.player.isMuted.and.returnValue(true);
      jasmine.clock().tick(2100);
      expect(playback.notice()).toBe('sound');
      component.player.isMuted.and.returnValue(false);
      jasmine.clock().tick(900);
      expect(playback.notice()).toBe('');
      expect(remote.state().notice).toBe('');
    });

    it('rechecks after menus, backgrounding, and handsets reconnecting', () => {
      const controls = TestBed.inject(VideoPlayerControlService);
      const hidden = spyOnProperty(document, 'hidden').and.returnValue(false);
      component.player.getPlayerState.and.returnValue(STATE.PAUSED);
      jasmine.clock().tick(1000);
      controls.setMenuOpen(true);
      TestBed.tick();
      jasmine.clock().tick(5000);
      expect(playback.notice()).toBe('');
      controls.setMenuOpen(false);
      TestBed.tick();
      jasmine.clock().tick(3200);
      expect(playback.notice()).toBe('play');
      hidden.and.returnValue(true);
      component.handleVisibilityChange();
      expect(playback.notice()).toBe('');
      hidden.and.returnValue(false);
      component.handleVisibilityChange();
      jasmine.clock().tick(3200);
      expect(playback.notice()).toBe('play');
      remote.online.set(false);
      TestBed.tick();
      expect(playback.notice()).toBe('');
      component.player.getPlayerState.and.returnValue(STATE.PLAYING);
      remote.online.set(true);
      TestBed.tick();
      jasmine.clock().tick(4000);
      expect(playback.notice()).toBe('');
    });

    it('suppresses Enter while offline and starts a fresh check online', () => {
      const online = spyOnProperty(navigator, 'onLine').and.returnValue(false);
      component.player.getPlayerState.and.returnValue(STATE.PAUSED);
      component.onConnectionChange();
      jasmine.clock().tick(5000);
      expect(component.networkOffline()).toBeTrue();
      expect(playback.notice()).toBe('');
      online.and.returnValue(true);
      component.onConnectionChange();
      jasmine.clock().tick(3200);
      expect(playback.notice()).toBe('play');
    });

    it('reports verified outcomes separately from timeouts and cancellations', () => {
      const previous = window.umami;
      const track = jasmine.createSpy();
      window.umami = {track};
      try {
        remote.update({device:'apk', mode:'party', roomCode:'SECRET'});
        playback.requestNotice('play');
        playback.requestNotice('play');
        playback.resolved('play');
        playback.requestNotice('sound');
        playback.confirmNotice();
        playback.resolved('sound');
        playback.requestNotice('fullscreen');
        jasmine.clock().tick(10001);
        playback.requestNotice('play');
        playback.dismissNotice();
        const events = track.calls.allArgs();
        expect(events.filter(([name]) => name === 'Playback Notice Shown').length).toBe(4);
        expect(events.filter(([name]) => name === 'Playback Notice Confirmed').length).toBe(1);
        expect(events.filter(([name]) => name === 'Playback Notice Closed').map(([,data]) => data.result))
          .toEqual(['automatic','after_confirmation','timeout','cancelled']);
        expect(events[0][1]).toEqual({device:'apk', mode:'party', notice:'play'});
        expect(JSON.stringify(events)).not.toContain('SECRET');
      } finally { window.umami = previous; }
    });

    it('times out a silent start after ten seconds but keeps blocked playback actionable', () => {
      component.player.isMuted.and.returnValue(true);
      jasmine.clock().tick(900);
      expect(playback.notice()).toBe('');
      jasmine.clock().tick(1200);
      expect(remote.state().notice).toBe('sound');
      jasmine.clock().tick(10000);
      expect(remote.state().notice).toBe('');
      expect(remote.state().muted).toBeTrue();
      component.player.getPlayerState.and.returnValue(STATE.PAUSED);
      component.onAutoplayBlocked(component.player);
      jasmine.clock().tick(20000);
      expect(remote.state().notice).toBe('play');
      component.resumeFromNotice('play');
      expect(component.player.playVideo).toHaveBeenCalled();
      expect(playback.notice()).toBe('play');
      component.player.getPlayerState.and.returnValue(STATE.PLAYING);
      component.player.isMuted.and.returnValue(false);
      jasmine.clock().tick(900);
      expect(playback.notice()).toBe('');
    });

    it('retries fullscreen on TV Enter and lights only when the document is fullscreen', async () => {
      const fixture = TestBed.createComponent(PlaybackNoticeComponent);
      spyOn(playback, 'canFullscreen').and.returnValue(true);
      const enter = spyOn(document.documentElement, 'requestFullscreen').and.rejectWith(new Error('gesture required'));
      send('fullscreen');
      await Promise.resolve();
      fixture.detectChanges();
      expect(fixture.nativeElement.textContent).toContain('for fullscreen');
      expect(fixture.nativeElement.querySelector('kbd')?.textContent).toBe('ENTER');
      remote.update({device: 'tv'});
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('kbd')?.textContent).toBe('SELECT');
      expect(remote.state().fullscreen).toBeFalse();
      enter.and.resolveTo();
      window.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter'}));
      await Promise.resolve();
      expect(enter).toHaveBeenCalledTimes(2);
      expect(playback.fullscreen()).toBeFalse();
      spyOnProperty(document, 'fullscreenElement').and.returnValue(document.documentElement);
      document.dispatchEvent(new Event('fullscreenchange'));
      TestBed.tick();
      expect(remote.state().fullscreen).toBeTrue();
      expect(playback.notice()).toBe('');
    });

    it('blocks APK fullscreen and ignores commands while powered off', () => {
      spyOn(TestBed.inject(HelpersService), 'isAndroidApp').and.returnValue(true);
      const enter = spyOn(document.documentElement, 'requestFullscreen');
      send('fullscreen');
      playback.allow(true);
      expect(enter).not.toHaveBeenCalled();
      remote.update({off: true});
      send('vcr');
      send('volumeDown');
      expect(component.oldTVEnabled()).toBeFalse();
      expect(component.player.setVolume).not.toHaveBeenCalled();
    });
  });

  describe('captions', () => {
    beforeEach(() => {
      // Keep this about captions: skip the overlay and position timers that also start on PLAYING
      spyOn(component, 'initializeVideoOverlays');
      spyOn(component, 'startPositionUpdates');
      spyOn(component, 'hideCaptions').and.callThrough();
    });

    it('turns captions off once per video, not again after each buffering stall', () => {
      const player = fakePlayer(STATE.PLAYING);

      component.handlePlayingState(player);
      component.handlePlayingState(player); // playing again after a stall
      component.handlePlayingState(player);

      expect(component.hideCaptions).toHaveBeenCalledTimes(1);
    });

    it('turns captions off again for the next video', () => {
      const player = fakePlayer(STATE.PLAYING);

      component.handlePlayingState(player);
      currentVideo.set({ id: 'videoBBBBBB', artist: 'Oasis', song: 'Wonderwall' });
      component.handlePlayingState(player);

      expect(component.hideCaptions).toHaveBeenCalledTimes(2);
    });

    it('turns captions off again when the first clip starts, after the early call on player load', () => {
      const player = fakePlayer(STATE.PLAYING);

      component.hideCaptions(player); // from onPlayerReady, before YouTube has loaded captions
      component.handlePlayingState(player);

      expect(component.hideCaptions).toHaveBeenCalledTimes(2);
    });
  });

  describe('black strips over YouTube\'s title and logo', () => {
    const CAPTION_MASK_MS = 5000;

    beforeEach(() => {
      spyOn(component, 'handlePlayingState');
      component.apiReady.set(true);
      component.minStaticTimePassed.set(true);
    });

    it('stay for 5s from the moment the static lifts with the clip already playing', () => {
      component.isVideoPlaying.set(true);
      TestBed.tick(); // static lifts

      expect(component.showChannelSwitchStatic()).toBeFalse();
      jasmine.clock().tick(CAPTION_MASK_MS - 1);
      expect(component.captionMask()).toBeTrue();
      jasmine.clock().tick(1);
      expect(component.captionMask()).toBeFalse();
    });

    it('wait for the clip to start when the static lifted on its safety timeout (slow start)', () => {
      component.maxStaticTimePassed.set(true);
      TestBed.tick(); // static lifts, clip not playing yet

      expect(component.showChannelSwitchStatic()).toBeFalse();
      jasmine.clock().tick(10000); // the clip is still loading
      expect(component.captionMask()).toBeTrue();

      component.onPlayerStateChange({ data: STATE.PLAYING, target: fakePlayer(STATE.PLAYING) });

      jasmine.clock().tick(CAPTION_MASK_MS - 1);
      expect(component.captionMask()).toBeTrue();
      jasmine.clock().tick(1);
      expect(component.captionMask()).toBeFalse();
    });

    it('do not restart their timer when playback resumes after a stall', () => {
      component.isVideoPlaying.set(true);
      TestBed.tick();
      jasmine.clock().tick(3000);

      component.onPlayerStateChange({ data: STATE.PLAYING, target: fakePlayer(STATE.PLAYING) });
      jasmine.clock().tick(2000);

      expect(component.captionMask()).toBeFalse();
    });
  });

  describe('player errors', () => {
    let player: ReturnType<typeof fakePlayer>;

    beforeEach(() => {
      player = fakePlayer(STATE.UNSTARTED);
      component.player = player;
    });

    it('reports "not found" and "can\'t be embedded" videos as unavailable', () => {
      for (const code of [100, 101, 150]) {
        queueService.markVideoAsUnavailable.calls.reset();

        component.onPlayerError({ data: code });

        expect(queueService.markVideoAsUnavailable).withContext(`error ${code}`).toHaveBeenCalledOnceWith('videoAAAAAA', code);
      }
    });

    it('retries a player error (5) once by reloading the same video', () => {
      component.onPlayerError({ data: 5 });
      jasmine.clock().tick(1000);

      expect(player.loadVideoById).toHaveBeenCalledOnceWith({ videoId: 'videoAAAAAA' });
      expect(queueService.markVideoAsUnavailable).not.toHaveBeenCalled();
      expect(queueService.removeVideoLocally).not.toHaveBeenCalled();
    });

    it('skips a video that keeps failing with player errors, without reporting it', () => {
      for (const code of [5, 2]) {
        queueService.removeVideoLocally.calls.reset();
        component.loadAttempts = 0;

        component.onPlayerError({ data: code });
        component.onPlayerError({ data: code });

        expect(queueService.removeVideoLocally).withContext(`error ${code}`).toHaveBeenCalledOnceWith('videoAAAAAA');
        expect(queueService.markVideoAsUnavailable).withContext(`error ${code}`).not.toHaveBeenCalled();
      }
    });
  });
});
