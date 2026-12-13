import { CUSTOM_ELEMENTS_SCHEMA, provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import { environment } from '../../../environments/environment';
import { Channel } from '../../models/video.model';
import { RemoteCommand } from '../../remote/protocol';
import { RemoteLifecycle } from '../../remote/remote-lifecycle';
import { RemoteService } from '../../remote/remote.service';
import { HelpersService } from '../../services/helpers.service';
import { ModalStateService } from '../../services/modal-state.service';
import { QueueService } from '../../services/queue.service';
import { ShareLinkService } from '../../services/share-link.service';
import { VideoPlayerControlService } from '../../services/video-player-control.service';
import { YoutubeService } from '../../services/youtube.service';
import { ShareLink } from '../../utils/share-link.utils';
import { PowerButtonComponent } from '../power-button/power-button.component';
import { HomeComponent } from './home.component';

class TestRemote extends RemoteService {
  override readonly commands = new Subject<RemoteCommand>();
}

describe('HomeComponent', () => {
  let initializeQueue: jasmine.Spy;
  let resolveLandingChannel: jasmine.Spy;
  let markSharedClipOpened: jasmine.Spy;
  let landing: ShareLink;
  let remote: TestRemote;
  let originalState: unknown;

  function createComponent(): HomeComponent {
    return TestBed.createComponent(HomeComponent).componentInstance;
  }

  beforeEach(async () => {
    originalState = history.state;
    remote = new TestRemote();
    landing = { channel: null, videoId: null };
    initializeQueue = jasmine.createSpy('initializeQueue').and.resolveTo();
    // Same rule as the real service: the link's channel wins over the fallback
    resolveLandingChannel = jasmine
      .createSpy('resolveLandingChannel')
      .and.callFake((fallback: Channel) => landing.channel ?? fallback);
    markSharedClipOpened = jasmine.createSpy('markSharedClipOpened');

    await TestBed.configureTestingModule({
      imports: [HomeComponent],
      providers: [
        provideZonelessChangeDetection(),
        { provide: RemoteService, useValue: remote },
        { provide: HelpersService, useValue: {
          playStaticSound: jasmine.createSpy('playStaticSound'),
          isAndroidTV: () => false, isTvBrowser: () => false, getDeviceType: () => 'desktop'
        } },
        {
          provide: QueueService,
          useValue: { initializeQueue, getLastSelectedChannel: () => Channel.DECADE_1990S }
        },
        {
          provide: YoutubeService,
          useValue: { checkBackendReady: () => Promise.resolve({ ready: true }), specialEventData: signal(null) }
        },
        {
          provide: ShareLinkService,
          useValue: { readLanding: () => landing, resolveLandingChannel, markSharedClipOpened, sharedClipPending: signal(false) }
        }
      ]
    })
      // Keep the real startup controls, without loading a player or network resources.
      .overrideComponent(HomeComponent, { set: { imports: [PowerButtonComponent], schemas: [CUSTOM_ELEMENTS_SCHEMA] } })
      .compileComponents();
  });

  afterEach(() => history.replaceState(originalState, ''));

  it('opens pairing from the power screen and reflects the connected phone', async () => {
    spyOnProperty(navigator, 'maxTouchPoints', 'get').and.returnValue(0);
    const open = spyOn(remote, 'openPairing');
    const fixture = TestBed.createComponent(HomeComponent);
    fixture.detectChanges();
    const button: HTMLButtonElement = fixture.nativeElement.querySelector('.phone-remote');
    expect(button.disabled).toBeTrue();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(button.disabled).toBeFalse();
    button.click();
    expect(open).toHaveBeenCalledTimes(1);
    expect(fixture.componentInstance.isPoweredOn()).toBeFalse();
    remote.pairingOpen.set(true);
    remote.paired.set(true);
    fixture.detectChanges();
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(button.textContent).toContain('Phone connected');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(fixture.componentInstance.isPoweredOn()).toBeFalse();
  });

  it('publishes standby metadata and starts synchronously in the approval gesture', async () => {
    spyOn(TestBed.inject(HelpersService), 'isAndroidTV').and.returnValue(true);
    const ready = {
      ready: true, cacheSize: 1, bumpersLoaded: true, bumpersCount: 1,
      specialEvent: { enabled: true, label: 'Festival', icon1: '🎸' }
    };
    spyOn(TestBed.inject(YoutubeService), 'checkBackendReady').and.resolveTo(ready);
    landing = { channel: Channel.ROCK, videoId: null };
    const component = createComponent();
    await component.ngOnInit();
    expect(remote.state()).toEqual(jasmine.objectContaining({
      off: true, mode: 'remote', device: 'apk', partyEnabled: environment.partyMode,
      channel: Channel.ROCK, special: 'Festival', specialIcon: '🎸'
    }));
    const lifecycle = TestBed.inject(RemoteLifecycle);
    lifecycle.approved.next();
    expect(component.isPoweredOn()).toBeTrue();
    expect(remote.state().off).toBeFalse();
    lifecycle.approved.next();
    expect(TestBed.inject(HelpersService).playStaticSound).toHaveBeenCalledTimes(1);
  });

  it('keeps standby paired, wakes again, then reports off before revoking a transfer', async () => {
    const component = createComponent();
    await component.ngOnInit();
    const disconnect = spyOn(remote, 'disconnect').and.callFake(() => expect(remote.state().off).toBeTrue());
    component.onPowerOn();
    remote.update({ mode: 'intro' });
    TestBed.inject(ModalStateService).openModal();
    TestBed.inject(VideoPlayerControlService).pauseVideo();
    remote.commands.next({ action: 'powerOff' });
    expect(component.isPoweredOn()).toBeFalse();
    expect(remote.state().off).toBeTrue();
    expect(remote.state().mode).toBe('remote');
    expect(TestBed.inject(ModalStateService).isAnyModalOpen()).toBeFalse();
    expect(TestBed.inject(VideoPlayerControlService).shouldPause()).toBeFalse();
    expect(disconnect).not.toHaveBeenCalled();
    remote.commands.next({ action: 'powerOn' });
    expect(component.isPoweredOn()).toBeTrue();
    expect(remote.state().off).toBeFalse();
    remote.commands.next({ action: 'watch' });
    expect(component.isPoweredOn()).toBeFalse();
    expect(disconnect).toHaveBeenCalledTimes(1);
  });

  for (const flag of ['partyResume', 'remoteWatch']) {
    it('consumes ' + flag + ' once after routing back to the selected channel', async () => {
      history.replaceState({ [flag]: true, navigationId: 10 }, '');
      landing = { channel: Channel.LIVE, videoId: null };
      const component = createComponent();
      await component.ngOnInit();
      expect(component.isPoweredOn()).toBeTrue();
      expect(initializeQueue).toHaveBeenCalledWith(Channel.LIVE, undefined);
      expect(history.state[flag]).toBeFalse();
      expect(history.state.navigationId).toBe(10);
    });
  }

  it('does not restart after power-off during party resume or after leaving Home', async () => {
    history.replaceState({ partyResume: true }, '');
    const fixture = TestBed.createComponent(HomeComponent);
    const startup = fixture.componentInstance.ngOnInit();
    remote.commands.next({ action: 'powerOff' });
    await startup;
    expect(fixture.componentInstance.isPoweredOn()).toBeFalse();
    fixture.destroy();
    remote.commands.next({ action: 'powerOn' });
    TestBed.inject(RemoteLifecycle).approved.next();
    expect(TestBed.inject(HelpersService).playStaticSound).not.toHaveBeenCalled();
  });

  it('starts on the last selected channel on a normal visit', async () => {
    await createComponent().ngOnInit();

    expect(initializeQueue).toHaveBeenCalledOnceWith(Channel.DECADE_1990S, undefined);
  });

  it('starts on the channel from the link', async () => {
    landing = { channel: Channel.ROCK, videoId: null };

    await createComponent().ngOnInit();

    expect(initializeQueue).toHaveBeenCalledOnceWith(Channel.ROCK, undefined);
  });

  it('starts on the channel from the link with the shared clip first', async () => {
    landing = { channel: Channel.ROCK, videoId: 'hTWKbfoikeg' };

    await createComponent().ngOnInit();

    expect(initializeQueue).toHaveBeenCalledOnceWith(Channel.ROCK, 'hTWKbfoikeg');
  });

  it('plays a clip-only link on the last selected channel', async () => {
    landing = { channel: null, videoId: 'hTWKbfoikeg' };

    await createComponent().ngOnInit();

    expect(initializeQueue).toHaveBeenCalledOnceWith(Channel.DECADE_1990S, 'hTWKbfoikeg');
  });

  it('starts one sound per power cycle, even if the remote repeats Enter', () => {
    const component = createComponent();
    const helpers = TestBed.inject(HelpersService);
    component.onPowerOn();
    component.onPowerOn();
    expect(helpers.playStaticSound).toHaveBeenCalledTimes(1);
    component.onPowerOff();
    component.onPowerOn();
    expect(helpers.playStaticSound).toHaveBeenCalledTimes(2);
  });

  it('marks the shared clip as opened when the TV is powered on', () => {
    const component = createComponent();

    component.onPowerOn();

    expect(component.isPoweredOn()).toBeTrue();
    expect(markSharedClipOpened).toHaveBeenCalledTimes(1);
  });
});
