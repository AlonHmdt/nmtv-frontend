import { HelpersService } from '../../services/helpers.service';
import { Component, OnInit, inject, signal, ChangeDetectionStrategy, DestroyRef } from '@angular/core';
import { VideoPlayerComponent } from '../video-player/video-player.component';
import { ChannelSelectorComponent } from '../channel-selector/channel-selector.component';
import { PowerButtonComponent } from '../power-button/power-button.component';
import { SupportCornerComponent } from '../support-corner/support-corner.component';
import { ShareCornerComponent } from '../share-corner/share-corner.component';
import { QueueService } from '../../services/queue.service';
import { YoutubeService } from '../../services/youtube.service';
import { ShareLinkService } from '../../services/share-link.service';

interface SpecialEventPlaylist {
  id: string;
  label: string;
}

interface SpecialEventConfig {
  enabled: boolean;
  id: string;
  label: string;
  playlists: SpecialEventPlaylist[];
}

interface BackendReadyResponse {
  ready: boolean;
  mode?: 'youtube_api' | 'database';
  cacheSize?: number;
  totalPlaylists?: number;
  bumpersLoaded?: boolean;
  bumpersCount?: number;
  loadingTime?: number;
  noaChannelReady?: boolean;
  specialEvent?: SpecialEventConfig;
}

type ReadyData = boolean | BackendReadyResponse;

@Component({
  selector: 'app-home',
  standalone: true,
  imports: [VideoPlayerComponent, ChannelSelectorComponent, PowerButtonComponent, SupportCornerComponent, ShareCornerComponent],
  templateUrl: './home.component.html',
  styleUrls: ['./home.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class HomeComponent implements OnInit {
  private readonly destroyRef = inject(DestroyRef);
  private helpersService = inject(HelpersService);
  private queueService = inject(QueueService);
  private youtubeService = inject(YoutubeService);
  private shareLinkService = inject(ShareLinkService);

  isPoweredOn = signal(false);
  isLoading = signal(true); // Start true to disable button, then set based on backend status
  isChannelSelectorOpen = signal(false);
  loadingProgress = signal(0); // 0-100 percentage
  backendIsReady = signal(false); // Track if backend successfully responded

  async ngOnInit(): Promise<void> {
    // Read the link the visitor arrived with: /rock opens a channel, ?v=<id> plays a shared clip first
    const landing = this.shareLinkService.readLanding();

    try {
      // Wait for backend to be ready with data first
      const backendReady = await this.waitForBackend();

      if (backendReady && !this.destroyRef.destroyed) {
        // Only load channel data after backend confirms it's ready
        // A channel in the link wins over the last selected channel
        const channel = this.shareLinkService.resolveLandingChannel(this.queueService.getLastSelectedChannel());
        await this.queueService.initializeQueue(channel, landing.videoId ?? undefined);
        if (!this.destroyRef.destroyed && history.state?.partyResume) {
          history.replaceState({ ...history.state, partyResume: false }, '');
          this.onPowerOn();
        }
      }
    } catch (error) {
      console.error('Error initializing app:', error);
    }
  }

  private async waitForBackend(): Promise<boolean> {
    let retries = 0;

    while (!this.destroyRef.destroyed) {
      const readyData: ReadyData = await this.youtubeService.checkBackendReady();
      if (this.destroyRef.destroyed) return false;
      
      // Update progress based on cache size from backend
      if (readyData && typeof readyData === 'object') {
        const cacheSize = readyData.cacheSize || 0;
        const totalPlaylists = readyData.totalPlaylists || 50;
        const progress = Math.min(95, Math.floor((cacheSize / totalPlaylists) * 100));
        this.loadingProgress.set(progress);
        
        // Store special event data for other components to use
        this.youtubeService.specialEventData.set(readyData.specialEvent || null);
      }
      
      if (readyData === true || (typeof readyData === 'object' && readyData.ready === true)) {
        this.loadingProgress.set(100);
        this.backendIsReady.set(true);
        this.isLoading.set(false);
        return true;
      }

      retries++;
      // Slow down after two minutes, but do not leave Power disabled after a long outage.
      await new Promise<void>(resolve => {
        const finish = () => {
          window.clearTimeout(timer);
          window.removeEventListener('online', finish);
          unregister();
          resolve();
        };
        const timer = window.setTimeout(finish, retries < 40 ? 3000 : 30000);
        const unregister = this.destroyRef.onDestroy(finish);
        window.addEventListener('online', finish);
      });
    }

    return false;
  }

  onPowerOn(): void {
    if (this.isPoweredOn()) return;
    // Start the sound in the user gesture. The player owns the canvas and stops the sound.
    this.helpersService.playStaticSound();
    this.isPoweredOn.set(true);
    this.shareLinkService.markSharedClipOpened();
    // Power button click provides the user interaction needed for iOS autoplay
    // Video will start with the last selected channel (or default channel)
  }

  onPowerOff(): void {
    this.isPoweredOn.set(false);
  }

  onMenuStateChange(isOpen: boolean): void {
    this.isChannelSelectorOpen.set(isOpen);
  }
}
