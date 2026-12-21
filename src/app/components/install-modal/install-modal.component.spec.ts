import { provideZonelessChangeDetection, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HelpersService } from '../../services/helpers.service';
import { PwaService } from '../../services/pwa.service';
import { TvPlatform } from '../../utils/tv-platform.utils';
import { InstallModalComponent } from './install-modal.component';

describe('InstallModalComponent', () => {
  let fixture: ComponentFixture<InstallModalComponent>;
  let tvPlatform: TvPlatform | null;
  const isStandalone = signal(false);
  const installPrompt = signal<object | null>(null);
  const promptInstall = jasmine.createSpy('promptInstall').and.resolveTo();

  async function openModal(): Promise<InstallModalComponent> {
    await TestBed.configureTestingModule({
      imports: [InstallModalComponent],
      providers: [
        provideZonelessChangeDetection(),
        {
          provide: HelpersService,
          useValue: { isTV: () => tvPlatform !== null, isTvBrowser: () => tvPlatform !== null, getTvPlatform: () => tvPlatform }
        },
        {
          provide: PwaService,
          useValue: { isStandalone, installPrompt, promptInstall, isIOS: signal(false), isMac: signal(false), isAndroid: signal(false) }
        }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(InstallModalComponent);
    fixture.componentInstance.open();
    await fixture.whenStable();
    return fixture.componentInstance;
  }

  function text(): string {
    return fixture.nativeElement.textContent.replace(/\s+/g, ' ');
  }

  beforeEach(() => {
    tvPlatform = null;
    isStandalone.set(false);
    installPrompt.set(null);
    promptInstall.calls.reset();
  });

  afterEach(() => {
    fixture?.componentInstance.close();
    fixture?.destroy();
  });

  it('shows the install options on phones and desktops', async () => {
    tvPlatform = null;
    const modal = await openModal();

    expect(modal.currentView()).toBe('menu');
    expect(text()).toContain('Install on this device');
  });

  it('offers a direct download and instructions together on a compatible TV browser', async () => {
    tvPlatform = 'firetv';
    const modal = await openModal();

    expect(modal.currentView()).toBe('tv-apk');
    expect(fixture.nativeElement.querySelector('a.nmtv-dialog-action')?.getAttribute('href')).toBe('https://nmtv.online/apk');
    expect(text()).toContain('Downloader by AFTVnews');
    expect(text()).toContain('nmtv.online/apk');
    expect(text()).toContain('If prompted');
    expect(text()).not.toContain('Install on this device');
    expect(fixture.nativeElement.querySelector('.modal-content--tv')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('.support-section img')?.getAttribute('src')).toBe('/images/support-qr-compact.png');
    expect(fixture.nativeElement.querySelector('.support-section a')).toBeNull();
    expect(text()).not.toContain('Scan with your phone');
  });

  it('uses the support QR even when the TV browser falls back to the chooser', async () => {
    tvPlatform = 'other';
    const modal = await openModal();

    expect(modal.currentView()).toBe('menu');
    expect(fixture.nativeElement.querySelector('.support-section img')?.getAttribute('src')).toBe('/images/support-qr-compact.png');
    expect(fixture.nativeElement.querySelector('.support-section a')).toBeNull();
  });

  it('opens TV setup from the chooser and keeps the support banner visible', async () => {
    const modal = await openModal();
    const choices = fixture.nativeElement.querySelectorAll('.nmtv-dialog-choice');
    choices[1].click();
    await fixture.whenStable();

    expect(modal.currentView()).toBe('tv-setup');
    expect(text()).toContain('Download APK for manual transfer');
    expect(text()).toContain('Downloader by AFTVnews');
    expect(fixture.nativeElement.querySelector('.support-section a')?.getAttribute('href')).toContain('buymeacoffee.com');
    expect(fixture.nativeElement.querySelector('.support-section--tv')).toBeNull();
    expect(fixture.nativeElement.querySelector('.modal-content--tv')).toBeNull();

    fixture.nativeElement.querySelector('.back-button').click();
    await fixture.whenStable();
    expect(modal.currentView()).toBe('menu');
  });

  it('still offers TV setup when the web app is already installed', async () => {
    isStandalone.set(true);
    const modal = await openModal();

    expect(modal.currentView()).toBe('tv-setup');
    expect(fixture.nativeElement.querySelector('.back-button')).toBeNull();
  });

  it('opens the browser install prompt when available', async () => {
    installPrompt.set({});
    const modal = await openModal();

    modal.selectThisDevice();

    expect(promptInstall).toHaveBeenCalledTimes(1);
    expect(modal.isOpen()).toBeFalse();
  });

  it('gives the user a way back to the player when installing is unavailable', async () => {
    spyOnProperty(navigator, 'userAgent').and.returnValue('Mozilla/5.0 (X11; Linux x86_64) Firefox/145.0');
    const modal = await openModal();

    modal.selectThisDevice();
    await fixture.whenStable();
    expect(text()).toContain('Continue watching');
    fixture.nativeElement.querySelector('.continue-button').click();
    expect(modal.isOpen()).toBeFalse();
  });

  it('closes with the Back button of a TV remote', async () => {
    tvPlatform = 'firetv';
    const modal = await openModal();

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'GoBack', keyCode: 461 } as KeyboardEventInit));

    expect(modal.isOpen()).toBeFalse();
  });
});
