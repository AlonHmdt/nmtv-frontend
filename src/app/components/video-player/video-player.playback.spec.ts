import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Channel, VideoItem } from '../../models/video.model';
import { CustomPlaylistService } from '../../services/custom-playlist.service';
import { EasterEggService } from '../../services/easter-egg.service';
import { HelpersService } from '../../services/helpers.service';
import { QueueService } from '../../services/queue.service';
import { VideoPlayerControlService } from '../../services/video-player-control.service';
import { YoutubeService } from '../../services/youtube.service';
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
