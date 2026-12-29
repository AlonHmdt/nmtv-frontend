import { canInstallApk } from './utils/tv-platform.utils';
import { RemoteExtras } from './remote/remote-extras';
import { RemoteService } from './remote/remote.service';
import { RemoteLifecycle } from './remote/remote-lifecycle';
import { PlaybackRemoteService } from './remote/playback-remote.service';
import { RemotePairingComponent } from './remote/remote-pairing.component';
import { afterNextRender, Component, ChangeDetectionStrategy, Injector, OnInit, inject } from '@angular/core';
import { environment } from '../environments/environment';
import { DOCUMENT } from '@angular/common';
import { RouterOutlet } from '@angular/router';
import { PwaService } from './services/pwa.service';
import { HelpersService } from './services/helpers.service';
import { inject as injectAnalytics } from '@vercel/analytics';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RemotePairingComponent, RemoteExtras],
  templateUrl: './app.html',
  styleUrl: './app.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class App implements OnInit {
  private readonly injector = inject(Injector);
  private firstRoute = true;

  routeActivated(): void {
    if (!this.firstRoute) return;
    this.firstRoute = false;
    afterNextRender(() => window.dispatchEvent(new Event('nmtv-ready')), { injector: this.injector });
  }

  private pwaService = inject(PwaService); // Initialize PWA service early to catch install prompt
  private helpersService = inject(HelpersService);
  private document = inject(DOCUMENT);

  private readonly remote = inject(RemoteService);
  private readonly lifecycle = inject(RemoteLifecycle);
  private readonly playback = inject(PlaybackRemoteService);
  protected readonly remoteDisplay = this.remote.enabled
    && !location.pathname.startsWith('/preview')
    && (this.helpersService.isTV() || !navigator.maxTouchPoints);

  allow(fullscreen: boolean) {
    this.lifecycle.approved.next();
    this.playback.allow(fullscreen);
  }

  ngOnInit(): void {
    if (this.remoteDisplay && !['/remote', '/party'].includes(location.pathname)) {
      this.remote.startTV();
      this.remote.update({setupAvailable: this.helpersService.isTvBrowser() &&
        canInstallApk(this.helpersService.getTvPlatform())});
    }
    if (environment.partyMode && this.pwaService.isStandalone() && location.pathname === '/' && !location.search && !location.hash) {
      try {
        const last=JSON.parse(localStorage.getItem('party.lastGuest') || 'null');
        if(last && /^[A-Z2-9]{6}$/.test(last.code) && Date.now()-last.at < 8*3600000) {
          location.replace('/party#'+last.code);
          return;
        }
      } catch {localStorage.removeItem('party.lastGuest');}
    }
    // Initialize Vercel Analytics at app level
    if (environment.production || !environment.partyMode) {
      injectAnalytics({beforeSend: event => {
        const url = new URL(event.url, location.origin);
        if (url.pathname.startsWith('/party') || url.pathname === '/remote') {
          url.hash = '';
          url.search = '';
          return {...event, url:url.href};
        }
        return event;
      }});
    }

    // Lighter rendering for TVs (the app and TV browsers both run on weak hardware)
    if (this.helpersService.isTV()) {
      this.document.body.classList.add('android-tv-mode');
    }

    this.trackTvVisit();
  }

  /**
   * Reports one "TV Visit" event per page load for TVs, so Umami can tell TV visitors
   * apart from phones and desktops (its browser report can't).
   * source: 'app' = our Android TV APK, 'browser' = the TV's built-in browser.
   */
  private trackTvVisit(): void {
    const isApp = this.helpersService.isAndroidTV();
    const platform = isApp ? 'androidtv' : this.helpersService.isTvBrowser() ? this.helpersService.getTvPlatform() : null;
    if (!platform) return;

    const eventData = { platform, source: isApp ? 'app' : 'browser' };

    // The Umami script loads with `defer` and may not be ready yet; retry for a few seconds
    let attemptsLeft = 10;
    const send = (): void => {
      if (window.umami) {
        window.umami.track('TV Visit', eventData);
      } else if (--attemptsLeft > 0) {
        setTimeout(send, 500);
      }
    };
    send();
  }
}
