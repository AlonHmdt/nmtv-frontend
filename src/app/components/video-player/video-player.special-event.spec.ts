import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Channel, VideoItem } from '../../models/video.model';
import { CustomPlaylistService } from '../../services/custom-playlist.service';
import { EasterEggService } from '../../services/easter-egg.service';
import { HelpersService } from '../../services/helpers.service';
import { QueueService } from '../../services/queue.service';
import { YoutubeService } from '../../services/youtube.service';
import { VideoPlayerComponent } from './video-player.component';

const CHRISTMAS = { enabled: true, id: 6, label: 'Christmas', icon1: '❄️', icon2: '🎅', playlists: [] };

/**
 * Covers the "special event is live" hints: the emoji sticker on the logo
 * and the notice shown after power-on with the device's way to open the menu.
 */
describe('VideoPlayerComponent - special event hints', () => {
  let specialEventData: ReturnType<typeof signal<any>>;

  type Device = 'androidtv' | 'tvbrowser' | 'desktop' | 'mobile';

  function create(device: Device = 'desktop'): any {
    const helpers = TestBed.inject(HelpersService);
    spyOn(helpers, 'isAndroidTV').and.returnValue(device === 'androidtv');
    spyOn(helpers, 'isTvBrowser').and.returnValue(device === 'tvbrowser');
    spyOn(helpers, 'getDeviceType').and.returnValue(
      device === 'androidtv' ? 'androidtv' : device === 'desktop' ? 'desktop' : 'mobile'
    );
    return TestBed.runInInjectionContext(() => new VideoPlayerComponent());
  }

  beforeEach(() => {
    specialEventData = signal<any>(null);

    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        {
          provide: QueueService,
          useValue: {
            removeVideoLocally: () => {},
            markVideoAsUnavailable: () => {},
            currentVideo: signal<VideoItem | undefined>(undefined),
            upcomingVideo: signal(undefined),
            currentChannel: signal(Channel.ROCK),
            currentPlaylistLabel: signal(''),
            oldTVEnabled: signal(false),
            getRestoredState: () => signal(null)
          }
        },
        { provide: YoutubeService, useValue: { specialEventData } },
        { provide: EasterEggService, useValue: { isUnlocked: signal(false) } },
        { provide: CustomPlaylistService, useValue: { getPlaylistIds: () => [] } }
      ]
    });

    jasmine.clock().install();
  });

  afterEach(() => {
    jasmine.clock().uninstall();
  });

  describe('logo sticker', () => {
    it('is hidden when no special event is live', () => {
      const component = create();
      expect(component.specialEventBadge()).toBeNull();
      component.ngOnDestroy();
    });

    it("shows the event's first emoji while the event is live", () => {
      const component = create();
      specialEventData.set(CHRISTMAS);
      expect(component.specialEventBadge()).toBe('❄️');
      expect(component.specialEventLabel()).toBe('Christmas');
      component.ngOnDestroy();
    });

    it('falls back to a star when the event has no emoji', () => {
      const component = create();
      specialEventData.set({ ...CHRISTMAS, icon1: '' });
      expect(component.specialEventBadge()).toBe('⭐');
      component.ngOnDestroy();
    });

    it('is hidden when the backend reports the event as disabled', () => {
      const component = create();
      specialEventData.set({ enabled: false });
      expect(component.specialEventBadge()).toBeNull();
      component.ngOnDestroy();
    });
  });

  describe('power-on notice', () => {
    it('does not show without a live special event', () => {
      const component = create();
      TestBed.tick();
      expect(component.showSpecialEventNotice()).toBeFalse();
      component.ngOnDestroy();
    });

    it('shows when a special event is live, then hides after 6 seconds', () => {
      const component = create();
      specialEventData.set(CHRISTMAS);
      TestBed.tick();
      expect(component.showSpecialEventNotice()).toBeTrue();

      jasmine.clock().tick(5999);
      expect(component.showSpecialEventNotice()).toBeTrue();
      jasmine.clock().tick(1);
      expect(component.showSpecialEventNotice()).toBeFalse();
      component.ngOnDestroy();
    });

    it('shows only once per power-on, even if the event data comes back again', () => {
      const component = create();
      specialEventData.set(CHRISTMAS);
      TestBed.tick();
      jasmine.clock().tick(6000);

      specialEventData.set(null);
      TestBed.tick();
      specialEventData.set({ ...CHRISTMAS });
      TestBed.tick();
      expect(component.showSpecialEventNotice()).toBeFalse();
      component.ngOnDestroy();
    });

    it('shows again on the next power-on (a new player)', () => {
      const first = create();
      specialEventData.set(CHRISTMAS);
      TestBed.tick();
      jasmine.clock().tick(6000);
      first.ngOnDestroy();

      const second = TestBed.runInInjectionContext(() => new VideoPlayerComponent()) as any;
      TestBed.tick();
      expect(second.showSpecialEventNotice()).toBeTrue();
      second.ngOnDestroy();
    });
  });

  describe('menu hint in the notice', () => {
    const cases: [Device, string][] = [
      ['androidtv', 'hold SELECT for the menu'],
      ['tvbrowser', 'open the menu'],
      ['desktop', 'press SPACE'],
      ['mobile', 'tap ☰']
    ];

    for (const [device, hint] of cases) {
      it(`tells ${device} viewers to "${hint}"`, () => {
        const component = create(device);
        expect(component.specialEventNoticeHint).toBe(hint);
        component.ngOnDestroy();
      });
    }
  });
});
