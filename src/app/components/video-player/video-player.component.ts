import { PlaybackCheck, PlaybackSample } from '../../remote/playback-check';
import { PlaybackOverlayComponent } from '../playback-overlay/playback-overlay.component';
import { Component, OnInit, OnDestroy, AfterViewInit, inject, signal, effect, ChangeDetectionStrategy, ViewChild, ElementRef, computed, untracked, input, NgZone } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { PlaybackNoticeComponent } from './playback-notice.component';
import { PlaybackRemoteService } from '../../remote/playback-remote.service';
import { RemoteService } from '../../remote/remote.service';
import { RemoteCommand } from '../../remote/protocol';
import { CommonModule } from '@angular/common';
import { QueueService } from '../../services/queue.service';
import { YoutubeService } from '../../services/youtube.service';
import { VideoPlayerControlService } from '../../services/video-player-control.service';
import { HelpersService } from '../../services/helpers.service';
import { EasterEggService } from '../../services/easter-egg.service';
import { CustomPlaylistService } from '../../services/custom-playlist.service';
import { ModalStateService } from '../../services/modal-state.service';
import { VideoItem, Channel, Channels, getNavigationChannels } from '../../models/video.model';
import { OldTVEffect, EffectMode } from './tv-static-effect';
import { PlaybackWatch } from '../../utils/playback-watch';
import { UmamiHeartbeat } from '../../utils/umami-heartbeat';
import { parseVideoTitle } from '../../utils/share-link.utils';


declare var YT: any;

const AUTO_FETCH_VIDEO_YEAR = false;

@Component({
  selector: 'app-video-player',
  standalone: true,
  imports: [CommonModule, PlaybackOverlayComponent, PlaybackNoticeComponent],
  templateUrl: './video-player.component.html',
  styleUrls: ['./video-player.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class VideoPlayerComponent implements OnInit, AfterViewInit, OnDestroy {
  queueService = inject(QueueService);
  private youtubeService = inject(YoutubeService);
  private videoPlayerControl = inject(VideoPlayerControlService);
  private helpersService = inject(HelpersService);
  public easterEggService = inject(EasterEggService);
  private customPlaylistService = inject(CustomPlaylistService);
  private modalState = inject(ModalStateService);
  private ngZone = inject(NgZone);
  readonly remote = inject(RemoteService);
  private readonly playback = inject(PlaybackRemoteService);
  readonly remoteNotice = this.playback.notice;
  private readonly soundBlocked = signal(false);
  private playerReady = false;


  @ViewChild('staticCanvas') staticCanvas?: ElementRef<HTMLCanvasElement>;

  // Input to track if channel selector menu is open
  isChannelSelectorOpen = input<boolean>(false);

  player: any;
  overlayState = signal<{
    playingNow: { visible: boolean; animating: boolean };
    playingNext: { visible: boolean; animating: boolean };
  }>({
    playingNow: { visible: false, animating: false },
    playingNext: { visible: false, animating: false }
  });
  currentVideo = this.queueService.currentVideo;
  upcomingVideo = this.queueService.upcomingVideo;
  currentChannel = this.queueService.currentChannel;
  currentChannelConfig = computed(() => {
    const channel = this.currentChannel();
    
    // First, check in the static Channels array
    let config = Channels.find(c => c.id === channel);
    
    // If not found (special channel), get it from navigation channels
    if (!config) {
      const specialEnabled = !!this.youtubeService.specialEventData()?.enabled;
      const allChannels = getNavigationChannels(specialEnabled);
      config = allChannels.find(c => c.id === channel);
    }
    
    return config;
  });
  oldTVEnabled = this.queueService.oldTVEnabled;
  showChannelSwitchStatic = signal(true); // Show static when switching channels (starts true for power-on)
  minStaticTimePassed = signal(false); // Minimum power-on / switch duration
  captionMask = signal(true); // Black strips over YouTube's title bar and bottom logo row while a new video starts
  showUnmuteMessage = signal(false); // Show "Tap to unmute" message on iOS
  showVintageChannelIndicator = signal(false); // Show vintage channel name in top right corner
  volumeLevel = signal(100); // Volume level from 0-100
  showVolumeIndicator = signal(false); // Show vintage volume indicator
  isAndroidTv = signal(this.helpersService.isAndroidTV());
  // Emoji sticker on the logo while a special event is live, so viewers know to look in the menu
  specialEventBadge = computed(() => {
    const event = this.youtubeService.specialEventData();
    return event?.enabled ? (event.icon1 || '⭐') : null;
  });
  specialEventLabel = computed(() => this.youtubeService.specialEventData()?.label || 'Special event');
  showSpecialEventNotice = signal(false); // Brief notice after power-on that a special event is live
  // How to reach the menu on this device (matches the power screen's guide)
  readonly specialEventNoticeHint = this.helpersService.isAndroidTV() ? 'hold SELECT for the menu'
    : this.helpersService.isTvBrowser() ? 'open the menu'
    : this.helpersService.getDeviceType() === 'desktop' ? 'press SPACE'
    : 'tap ☰';
  private specialEventNoticeShown = false;
  isUserMuted = signal(false); // Track if user explicitly muted the player

  private readonly watch = new PlaybackWatch();
  private readonly heartbeat = new UmamiHeartbeat(
    'Playback Heartbeat', () => this.player?.getPlayerState() === YT.PlayerState.PLAYING,
  );
  private monitor?: number;
  private missingSince?: number;
  private nextRetry = 0;
  private wasOffline = false;
  private playedCurrent = false;
  private destroyed = false;
  readonly reconnecting = signal(false);

  private overlayTimeouts: number[] = [];
  private apiReady = signal(false);
  private overlaysStarted = false;
  private isFirstVideo = true; // Track if this is the first video (startup or channel change)
  private captionsHiddenForVideoId: string | null = null; // Captions are turned off once per video
  private firstVideoStartSeconds = 0; // Where the first video was started (random mid-song point)
  private sharedClipRestarted = false; // A too-short shared clip is replayed from the start only once

  private loadAttempts = 0;
  private timeouts = new Map<string, number>(); // Centralized timeout management
  private oldTVEffect: OldTVEffect | null = null;
  private isAwaitingIOSUnmute = false; // Track if waiting for user interaction to unmute on iOS

  // Channel state persistence - restored state from QueueService
  private restoredState = this.queueService.getRestoredState();
  private positionUpdateInterval: number | null = null;

  // Touch gesture tracking
  private touchStart = { x: 0, y: 0, time: 0 };
  private touchEnd = { x: 0, y: 0 };
  private lastSwipeTime = 0;
  private readonly swipeConfig = {
    minDistance: 80,
    maxTime: 500,
    minVelocity: 0.3,
    maxHorizontalRatio: 0.5,
    debounceMs: 300
  };

  // Event listener bound handlers for proper cleanup
  private readonly boundHandlers = {
    keyPress: this.handleKeyPress.bind(this),
    touchStart: this.handleTouchStart.bind(this),
    touchEnd: this.handleTouchEnd.bind(this),
    visibilityChange: this.handleVisibilityChange.bind(this)
  }
  // Minimum static on power-on and channel switch. The new video loads and starts playing muted behind it,
  // so part of YouTube's caption time passes there.
  private readonly CHANNEL_SWITCH_DELAY_MS = 2000;
  private readonly PLAYBACK_NUDGE_DELAYS_MS = [500, 1500, 3000, 6000]; // When to nudge a slow start
  private readonly CAPTION_MASK_MS = 5000; // How long the caption strips stay once the new video is on screen
  private readonly VOLUME_STEP = 5; // Volume adjustment step (5%)
  private readonly VOLUME_INDICATOR_DURATION = 2000; // Show volume indicator for 2 seconds

  // Dynamic available channels (includes special when enabled, excludes NOA when locked)
  private availableChannels = computed(() => {
    const specialEnabled = !!this.youtubeService.specialEventData()?.enabled;
    const allChannels = getNavigationChannels(specialEnabled).map(ch => ch.id);
    
    // Add NOA if unlocked
    if (this.easterEggService.isUnlocked()) {
      allChannels.push(Channel.NOA);
    }
    
    return allChannels;
  });

  constructor() {
    if (this.remote.enabled) {
      this.remote.commands.pipe(takeUntilDestroyed()).subscribe(command => this.onRemoteCommand(command));
      this.playback.allowed.pipe(takeUntilDestroyed()).subscribe(() => {
        if (!this.playerReady || this.videoPlayerControl.shouldPause()) return;
        if (!this.showChannelSwitchStatic() && !this.isUserMuted()) this.trySound();
        this.player.playVideo();
      });
      effect(() => {
        const video = this.currentVideo();
        const event = this.youtubeService.specialEventData();
        const audio = { volume: this.volumeLevel(), muted: this.isUserMuted() || this.soundBlocked() };
        const channel = this.currentChannel();
        untracked(() => this.remote.update({
          ...audio, channel, ...this.clipMetadata(video),
          special: event?.enabled ? (event.label || 'Special').slice(0, 80) : '',
          specialIcon: event?.enabled ? (event.icon1 || '⭐').slice(0, 32) : '',
        }));
      });
      effect(() => {
        const available = this.playbackAvailable();
        untracked(() => available ? this.checkPlayback() : this.playbackCheck.reset());
      });
    }

    // Once per power-on: when a special event is live, announce it for a few seconds
    effect(() => {
      if (!this.specialEventBadge() || this.specialEventNoticeShown) return;
      this.specialEventNoticeShown = true;
      untracked(() => this.showSpecialEventNotice.set(true));
      setTimeout(() => this.showSpecialEventNotice.set(false), 6000);
    });

    // Watch for when video changes (initial load or channel switch)
    effect(onCleanup => {
      const video = this.currentVideo();
      const ready = this.apiReady();
      this.watch.reset();
      if (video && ready) this.reconnecting.set(false);
      this.playedCurrent = false;
      this.loadAttempts = 0;
      this.clearNamedTimeout('playerRetry');
      onCleanup(() => this.playbackCheck.reset());
      
      // DON'T track restoredState as a dependency - read it only when loading
      // This prevents the effect from triggering when restoredState changes before the queue updates

      if (video && ready) {
        // Reset overlays for new video
        this.clearTimeouts();
        this.overlaysStarted = false;

        if (!this.player) {
          this.initPlayer();
        } else if (this.playerReady) {
          untracked(() => this.checkPlayback());
          if (this.isFirstVideo) {
            // Read restored state only when actually loading (untracked to avoid dependency)
            const restored = untracked(() => this.restoredState());
            
            // For channel switches, load directly at the desired time
            // Use restored position if available, but if videos were skipped, start fresh
            let startSeconds = this.getRandomStartTime(); // default
            
            if (restored) {
              if (restored.videoSkips > 0) {
                // Videos were skipped (e.g., bumpers) - start the target video fresh from beginning
                startSeconds = 0;
              } else {
                // No skips - use restored position
                startSeconds = restored.position;
              }
            }
            
            this.firstVideoStartSeconds = startSeconds;
            this.player.loadVideoById({
              videoId: video.id,
              startSeconds: startSeconds
            });
            this.isFirstVideo = false;
            
            // Clear restored state after using it
            if (restored) {
              untracked(() => this.queueService.clearRestoredState());
            }
          } else {
            this.player.loadVideoById({
              videoId: video.id
            });
          }
        }
      }
    });

    // Separate effect to hide static when both conditions are met
    effect(() => {
      const video = this.currentVideo();
      const ready = this.apiReady();
      const minTimePassed = this.minStaticTimePassed();
      const isPlaying = this.isVideoPlaying();
      const maxTimePassed = this.maxStaticTimePassed();

      // Hide static when video is ready AND minimum time has passed AND (video is playing OR max wait time passed)
      if (video && ready && minTimePassed && (isPlaying || maxTimePassed) && untracked(() => this.showChannelSwitchStatic())) {
        this.showChannelSwitchStatic.set(false);
        // Strips stay 5s from when the clip is actually playing. If the static lifted on its
        // safety timeout before playback began (slow TVs), the PLAYING handler starts the timer.
        if (isPlaying) {
          this.scheduleCaptionMaskHide();
        }
        // Stop static sound when effect ends
        this.helpersService.stopStaticSound();

        // Unmute the player now that the channel switch is complete, BUT only if user hasn't muted
        if (this.playerReady && !this.isAwaitingIOSUnmute && !this.isUserMuted()) {
          this.player.unMute();
        }
        untracked(() => this.checkPlayback());
      }
    });

    // Watch for Old TV effect toggle changes or channel switch static
    effect(() => {
      const enabled = this.oldTVEnabled();
      const channelSwitch = this.showChannelSwitchStatic();

      const reconnecting = this.reconnecting();
      if (this.oldTVEffect) {
        if (!reconnecting && (enabled || channelSwitch)) {
          // Set the appropriate mode based on which effect is active
          const mode: EffectMode = channelSwitch ? 'channelSwitch' : 'oldTV';
          this.oldTVEffect.setMode(mode);
          this.oldTVEffect.start();
        } else {
          this.oldTVEffect.stop();
        }
      }
    });

    // Watch for channel switches to show vintage channel indicator
    effect(() => {
      const channelSwitch = this.showChannelSwitchStatic();

      if (channelSwitch) {
        // Hide immediately when channel switch starts
        this.showVintageChannelIndicator.set(false);

        // Show vintage channel indicator 1 second after channel switch starts
        this.setNamedTimeout('vintageChannelShow', () => {
          this.showVintageChannelIndicator.set(true);

          // Hide after 6 seconds
          this.setNamedTimeout('vintageChannelHide', () => {
            this.showVintageChannelIndicator.set(false);
          }, 6000);
        }, 1000);
      }
    });

    // Watch for pause/resume signals from modals
    effect(() => {
      const shouldPause = this.videoPlayerControl.shouldPause();

      if (this.player) {
        if (shouldPause) {
          this.player.pauseVideo();
        } else {
          this.player.playVideo();
        }
      }
    });

    // Watch for channel switch requests from service
    effect(() => {
      const request = this.videoPlayerControl.channelSwitchRequest();

      if (request) {
        this.unmuteIfNeeded();

        if (request.withEffect) {
          this.initiateChannelSwitch();
          this.scheduleChannelLoad(request.channel);
        } else {
          // Direct switch without static effect
          void this.queueService.switchChannel(request.channel).catch(() => this.monitorPlayback());
        }

        // Clear the request after processing
        untracked(() => this.videoPlayerControl.clearChannelSwitchRequest());
      }
    });
  }

  // Centralized timeout management methods
  private setNamedTimeout(name: string, callback: () => void, delay: number): void {
    this.clearNamedTimeout(name);
    const timeoutId = window.setTimeout(callback, delay);
    this.timeouts.set(name, timeoutId);
  }

  private clearNamedTimeout(name: string): void {
    const timeoutId = this.timeouts.get(name);
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
      this.timeouts.delete(name);
    }
  }

  // YouTube shows its title bar and logo row for a few seconds when a video starts: keep them covered
  private showCaptionMask(): void {
    this.clearNamedTimeout('captionMask');
    this.captionMask.set(true);
  }

  private scheduleCaptionMaskHide(): void {
    this.setNamedTimeout('captionMask', () => this.captionMask.set(false), this.CAPTION_MASK_MS);
  }

  private clearAllNamedTimeouts(): void {
    this.timeouts.forEach(timeoutId => clearTimeout(timeoutId));
    this.timeouts.clear();
  }

  private getRandomStartTime(): number {
    // Random start time between 1:40 (100s) and 2:40 (160s)
    const MIN_START = 100;
    const MAX_START = 160;
    return Math.floor(Math.random() * (MAX_START - MIN_START + 1)) + MIN_START;
  }

  ngOnInit(): void {
    // Load YouTube API and set apiReady signal
    // This must happen in ngOnInit to ensure it runs before effects process
    this.loadYouTubeAPI();
    this.monitor = window.setInterval(() => this.monitorPlayback(), 2000);
    window.addEventListener('online', this.onConnectionChange);
    window.addEventListener('offline', this.onConnectionChange);

    // Add keyboard shortcut for testing: Press 'N' to skip to next video
    window.addEventListener('keydown', this.boundHandlers.keyPress);

    // Add touch event listeners for swipe gestures
    window.addEventListener('touchstart', this.boundHandlers.touchStart, { passive: true });
    window.addEventListener('touchend', this.boundHandlers.touchEnd, { passive: true });

    // Add visibility change listener to handle background/foreground transitions
    document.addEventListener('visibilitychange', this.boundHandlers.visibilityChange);
  }

  ngAfterViewInit(): void {
    if (!this.staticCanvas) return;
    this.oldTVEffect = new OldTVEffect(this.staticCanvas.nativeElement, 'channelSwitch', {
      tvMode: this.helpersService.isTV(),
      texturedSwitch: true
    });
    this.oldTVEffect.start();
    this.setNamedTimeout('minStatic', () => this.minStaticTimePassed.set(true), this.CHANNEL_SWITCH_DELAY_MS);
    this.setNamedTimeout('maxStatic', () => this.maxStaticTimePassed.set(true), 5000);
  }

  ngOnDestroy(): void {
    this.playerReady = false;
    this.playbackCheck.reset();
    this.playback.dismissNotice();
    this.destroyed = true;
    clearInterval(this.monitor);
    window.removeEventListener('online', this.onConnectionChange);
    window.removeEventListener('offline', this.onConnectionChange);
    this.clearTimeouts();
    this.clearAllNamedTimeouts();
    this.stopPositionUpdates();

    if (this.oldTVEffect) {
      this.oldTVEffect.destroy();
      this.oldTVEffect = null;
    }
    if (this.player) {
      this.player.destroy();
    }
    // Stop any playing static sound
    this.helpersService.stopStaticSound();

    // Remove event listeners using bound handlers
    window.removeEventListener('keydown', this.boundHandlers.keyPress);
    window.removeEventListener('touchstart', this.boundHandlers.touchStart);
    window.removeEventListener('touchend', this.boundHandlers.touchEnd);
    document.removeEventListener('visibilitychange', this.boundHandlers.visibilityChange);
  }

  /**
   * Handle page visibility changes (background/foreground transitions).
   * Keeps video playing in background for authentic TV experience.
   */
  private handleVisibilityChange(): void {
    if (document.hidden) this.playbackCheck.reset();
    else this.checkPlayback();
    this.watch.reset();
    if (!this.player) return;

    try {
      const playerState = this.player.getPlayerState();
      const shouldBePlaying = 
        !this.videoPlayerControl.shouldPause() && 
        !this.showChannelSwitchStatic();

      // Whether becoming visible or hidden, ensure video keeps playing
      // This mimics a real TV that keeps playing even when you're not watching
      if (shouldBePlaying && playerState !== YT.PlayerState.PLAYING) {
        this.player.playVideo();
      }
    } catch (e) {
      // Player might not be ready, ignore
    }
  }

  private handleKeyPress(event: KeyboardEvent): void {
    // A phone can open Party Mode while the TV menu is closed.
    if (document.querySelector('dialog.party-intro[open]')) return;
    // Press 'N' or 'n' to skip to next video (for testing)
    if (event.key === 'n' || event.key === 'N') {
      this.playNextVideo();
    }

    // Arrow Up/Down to change channels (only if menu and modals are closed)
    if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && !this.isChannelSelectorOpen() && !this.modalState.isAnyModalOpen()) {
      event.preventDefault(); // Prevent page scroll
      this.switchToNextChannel(event.key === 'ArrowUp');
    }

    // Arrow Left/Right to control volume (only if menu and modals are closed)
    if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') && !this.isChannelSelectorOpen() && !this.modalState.isAnyModalOpen()) {
      event.preventDefault(); // Prevent page scroll
      this.adjustVolume(event.key === 'ArrowRight');
    }
  }

  private handleTouchStart(event: TouchEvent): void {
    // Ignore touches that start inside a modal
    const target = event.target as HTMLElement;
    if (this.isInsideModal(target)) {
      return;
    }

    this.touchStart = {
      x: event.touches[0].clientX,
      y: event.touches[0].clientY,
      time: Date.now()
    };
  }

  private handleTouchEnd(event: TouchEvent): void {
    // Ignore touches that end inside a modal
    const target = event.target as HTMLElement;
    if (this.isInsideModal(target)) {
      return;
    }
    this.touchEnd = {
      x: event.changedTouches[0].clientX,
      y: event.changedTouches[0].clientY
    };
    this.handleSwipe();
  }

  private isInsideModal(element: HTMLElement): boolean {
    // Check if the element or any of its parents is a modal or menu
    let current: HTMLElement | null = element;
    while (current) {
      const classList = current.classList;
      if (classList && (
        classList.contains('modal-content') ||
        classList.contains('modal-backdrop') ||
        classList.contains('settings-modal') ||
        classList.contains('about-modal') ||
        classList.contains('side-menu') ||
        classList.contains('menu-overlay')
      )) {
        return true;
      }
      current = current.parentElement;
    }
    return false;
  }

  isVideoPlaying = signal(false); // Track if video is actually playing
  maxStaticTimePassed = signal(false); // Safety flag to force hide static

  private isMenuOpen(): boolean {
    // Check if the side menu is currently open by looking for visible menu-overlay
    const menuOverlay = document.querySelector('.menu-overlay');
    return menuOverlay ? !menuOverlay.classList.contains('hidden') : false;
  }

  private handleSwipe(): void {
    if (this.isMenuOpen() || !this.isSwipeValid()) {
      return;
    }

    const verticalDistance = this.touchStart.y - this.touchEnd.y;
    this.lastSwipeTime = Date.now();

    if (verticalDistance > this.swipeConfig.minDistance) {
      this.switchToNextChannel(false); // Swipe up - next channel
    } else if (verticalDistance < -this.swipeConfig.minDistance) {
      this.switchToNextChannel(true); // Swipe down - previous channel
    }
  }

  private isSwipeValid(): boolean {
    const now = Date.now();

    // Check debounce
    if (now - this.lastSwipeTime < this.swipeConfig.debounceMs) {
      return false;
    }

    const verticalDistance = this.touchStart.y - this.touchEnd.y;
    const horizontalDistance = Math.abs(this.touchStart.x - this.touchEnd.x);
    const swipeTime = now - this.touchStart.time;
    const velocity = Math.abs(verticalDistance) / swipeTime;

    // Validate swipe timing
    if (swipeTime > this.swipeConfig.maxTime) {
      return false;
    }

    // Validate swipe is mostly vertical
    if (horizontalDistance > Math.abs(verticalDistance) * this.swipeConfig.maxHorizontalRatio) {
      return false;
    }

    // Validate swipe velocity
    return velocity >= this.swipeConfig.minVelocity;
  }

  private switchToNextChannel(goUp: boolean): void {
    const nextChannel = this.calculateNextChannel(goUp);
    this.videoPlayerControl.requestChannelSwitch(nextChannel, true);
  }

  private calculateNextChannel(goUp: boolean): Channel {
    const availableChannels = this.availableChannels();
    const currentChannel = this.videoPlayerControl.channelSwitchRequest()?.channel ?? this.currentChannel();
    const currentIndex = availableChannels.indexOf(currentChannel);

    const nextIndex = goUp
      ? (currentIndex > 0 ? currentIndex - 1 : availableChannels.length - 1)
      : (currentIndex < availableChannels.length - 1 ? currentIndex + 1 : 0);

    return availableChannels[nextIndex];
  }

  private initiateChannelSwitch(): void {
    const alreadySwitching = this.showChannelSwitchStatic();
    if (!alreadySwitching) this.updatePlaybackPosition();
    this.stopPositionUpdates();

    this.playbackCheck.reset();
    this.showChannelSwitchStatic.set(true);
    this.showCaptionMask();
    this.minStaticTimePassed.set(false);
    this.isVideoPlaying.set(false);
    this.reconnecting.set(false);
    this.missingSince = undefined;
    this.nextRetry = 0;
    this.maxStaticTimePassed.set(false);
    this.isFirstVideo = true;
    this.clearChannelSwitchTimeouts();

    // Mute the player during channel switch to prevent audio bleed-through
    if (this.playerReady) {
      this.player.mute();
    }

    if (!alreadySwitching && !this.isUserMuted()) {
      this.helpersService.playStaticSound();
    }

    // Schedule max static timeout (safety fallback)
    this.setNamedTimeout('maxStatic', () => {
      this.maxStaticTimePassed.set(true);
    }, 5000);
  }

  private lastSwitchAt = -Infinity;

  private scheduleChannelLoad(nextChannel: Channel): void {
    const now = performance.now();
    const delayMs = now - this.lastSwitchAt < 250 ? 200 : 0;
    this.lastSwitchAt = now;
    void this.queueService.switchChannel(nextChannel, delayMs).catch(() => this.monitorPlayback());

    this.setNamedTimeout('minStatic', () => {
      this.minStaticTimePassed.set(true);
    }, this.CHANNEL_SWITCH_DELAY_MS);
  }

  private clearChannelSwitchTimeouts(): void {
    this.clearNamedTimeout('minStatic');
    this.clearNamedTimeout('maxStatic');
  }

  private adjustVolume(increase: boolean): void {
    if (!this.playerReady && !this.remote.paired()) return;

    // Calculate new volume level
    const currentVolume = this.volumeLevel();
    const newVolume = increase
      ? Math.min(100, currentVolume + this.VOLUME_STEP)
      : Math.max(0, currentVolume - this.VOLUME_STEP);

    // Update volume
    this.volumeLevel.set(newVolume);
    if (this.playerReady) {
      this.player.setVolume(newVolume);
      this.checkPlayback();
    }

    // Show volume indicator
    this.showVolumeIndicatorWithTimeout();
  }

  private showVolumeIndicatorWithTimeout(): void {
    // Show the indicator
    this.showVolumeIndicator.set(true);

    // Hide after duration
    this.setNamedTimeout('volumeIndicator', () => {
      this.showVolumeIndicator.set(false);
    }, this.VOLUME_INDICATOR_DURATION);
  }

  private clipMetadata(video?: VideoItem) {
    if (!video || video.isBumper) return { title: '', videoId: '' };
    const title = video.artist && video.song ? video.artist + ' - ' + video.song : video.title || video.song || '';
    return { title: title.slice(0, 200), videoId: video.id };
  }

  private onRemoteCommand({action, value}: RemoteCommand): void {
    if (!this.remote.paired() || this.remote.state().off) return;
    switch (action) {
      case 'volumeUp':
      case 'volumeDown':
        this.adjustVolume(action === 'volumeUp');
        if (this.isUserMuted() || this.soundBlocked()) this.trySound();
        break;
      case 'mute':
        this.toggleMute();
        break;
      case 'channelUp':
      case 'channelDown':
      case 'tune': {
        const channels = getNavigationChannels(!!this.youtubeService.specialEventData()?.enabled);
        const current = this.videoPlayerControl.channelSwitchRequest()?.channel ?? this.currentChannel();
        const index = channels.findIndex(ch => ch.id === current);
        const next = action === 'tune' ? channels.find(ch => ch.id === value)
          : channels[(Math.max(0, index) + (action === 'channelUp' ? 1 : -1) + channels.length) % channels.length];
        if (next && current !== next.id) {
          this.videoPlayerControl.setMenuOpen(false);
          this.videoPlayerControl.requestChannelSwitch(next.id);
        }
        break;
      }
    }
  }

  toggleMute(): void {
    if (!this.playerReady && !this.remote.paired()) return;
    if (this.isUserMuted() || this.soundBlocked() || this.isAwaitingIOSUnmute ||
        (this.playerReady && !this.showChannelSwitchStatic() && this.player.isMuted())) {
      this.trySound();
    } else {
      if (this.playerReady) this.player.mute();
      this.isUserMuted.set(true);
      this.showUnmuteMessage.set(true);
      this.helpersService.stopStaticSound();
    }
  }

  private trySound(): void {
    this.isAwaitingIOSUnmute = false;
    this.isUserMuted.set(false);
    this.showUnmuteMessage.set(false);
    this.soundBlocked.set(false);
    if (this.playerReady && !this.showChannelSwitchStatic()) {
      this.player.unMute();
      this.checkPlayback();
    }
  }

  resumeFromNotice(notice: 'play' | 'sound'): void {
    if (!this.playerReady || this.videoPlayerControl.shouldPause()) return;
    if (!this.isUserMuted()) this.trySound();
    if (notice === 'play') this.player.playVideo();
    this.checkPlayback();
  }

  readonly networkOffline = signal(navigator.onLine === false);
  private readonly playbackCheck = new PlaybackCheck(
    this.playback, () => this.readPlayback(), () => this.nudgePlayback(this.player),
    () => this.playback.requestNotice('play'),
  );

  private playbackAvailable(): boolean {
    return this.remote.paired() && this.remote.online() && !this.remote.pairingOpen() &&
      !this.isChannelSelectorOpen() && !this.videoPlayerControl.isMenuOpen() &&
      !this.videoPlayerControl.shouldPause() && !this.modalState.isAnyModalOpen();
  }

  private canCheckPlayback(): boolean {
    if (!this.playbackAvailable() || !this.playerReady || !this.player ||
        this.showChannelSwitchStatic() || this.reconnecting() || document.hidden || navigator.onLine === false) return false;
    const video = this.currentVideo();
    const id = this.player.getVideoData?.()?.video_id;
    return !!video && (!id || id === video.id);
  }

  private readPlayback(): PlaybackSample | undefined {
    if (!this.canCheckPlayback()) return;
    const state = this.player.getPlayerState();
    const volume = this.player.getVolume?.();
    if (Number.isFinite(volume) && volume >= 0 && volume <= 100) this.volumeLevel.set(volume);
    if (state === YT.PlayerState.PLAYING) {
      const blocked = !this.isUserMuted() && this.player.isMuted();
      this.soundBlocked.set(blocked);
      return this.isUserMuted() ? 'muted' : blocked ? 'sound' : 'playing';
    }
    return state === YT.PlayerState.PAUSED || state === YT.PlayerState.CUED ||
      state === YT.PlayerState.UNSTARTED ? 'play' : 'waiting';
  }

  private checkPlayback(): void {
    if (this.remote.paired() && this.playerReady) this.playbackCheck.schedule();
  }

  private onAutoplayBlocked(player: any): void {
    if (player !== this.player || !this.canCheckPlayback()) return;
    if (player.getPlayerState() !== YT.PlayerState.PLAYING && !player.isMuted() && !this.isUserMuted()) {
      // Some browsers allow a silent start even when audible playback is blocked.
      player.mute();
      player.playVideo();
    }
    this.checkPlayback();
  }

  private readonly onConnectionChange = () => {
    this.networkOffline.set(navigator.onLine === false);
    if (this.networkOffline()) this.playbackCheck.reset();
    else this.checkPlayback();
    this.watch.reset();
    this.nextRetry = 0;
    this.monitorPlayback();
  };

  private monitorPlayback(): void {
    if (this.destroyed || document.hidden || this.videoPlayerControl.shouldPause()) {
      this.watch.reset();
      return;
    }
    const now = performance.now();
    const video = this.currentVideo();
    const online = navigator.onLine !== false;
    if (!online) {
      this.wasOffline = true;
      this.watch.reset();
    }

    if (!video || !this.apiReady() || !this.player) {
      this.missingSince ??= now;
      const wait = now - this.missingSince;
      if (wait >= 8000 && !this.reconnecting()) {
        this.helpersService.stopStaticSound();
        this.reconnecting.set(true);
      }
      if (online && now >= this.nextRetry) {
        this.nextRetry = now + 8000;
        if (!video) void this.queueService.refillIfEmpty().catch(() => { /* next timed attempt */ });
        if (!this.apiReady() && (wait >= 12000 || this.wasOffline)) {
          document.querySelector('script[src="https://www.youtube.com/iframe_api"]')?.remove();
          this.loadYouTubeAPI();
        } else if (video && this.apiReady() && wait >= 8000) {
          this.initPlayer();
        }
      }
      return;
    }

    this.missingSince = undefined;
    this.reconnecting.set(false);
    if (!online) return;
    try {
      const id = this.player.getVideoData?.()?.video_id;
      if (id && id !== video.id) return;
      const state = this.player.getPlayerState();
      if (this.wasOffline) {
        this.wasOffline = false;
        if (state === YT.PlayerState.ENDED) {
          void this.playNextVideo();
          return;
        }
        if (state !== YT.PlayerState.PLAYING) this.player.playVideo();
      }
      // Do not skip an autoplay-blocked start or fight an intentional pause.
      const progressing = state === YT.PlayerState.PLAYING && this.playedCurrent;
      if (this.showChannelSwitchStatic() || (!progressing && state !== YT.PlayerState.BUFFERING)) {
        this.watch.reset();
        return;
      }
      const position = this.player.getCurrentTime();
      switch (this.watch.sample(position)) {
        case 'resume': this.player.playVideo(); break;
        case 'reload': this.player.loadVideoById({ videoId: video.id, startSeconds: position }); break;
        case 'skip': this.skipToNextVideo(video); break;
      }
    } catch { /* The iframe can be unavailable while reconnecting. */ }
  }

  private loadYouTubeAPI(): void {
    // Check if YT API is already loaded
    if ((window as any).YT && (window as any).YT.Player) {
      this.apiReady.set(true);
      return;
    }

    // If script tag exists but hasn't loaded yet, set up callback
    if (document.querySelector('script[src="https://www.youtube.com/iframe_api"]')) {
      // Script is loading, ensure callback is set
      if (!(window as any).onYouTubeIframeAPIReady) {
        (window as any).onYouTubeIframeAPIReady = () => {
          this.apiReady.set(true);
        };
      } else {
        // Callback already exists, we need to chain it
        const existingCallback = (window as any).onYouTubeIframeAPIReady;
        (window as any).onYouTubeIframeAPIReady = () => {
          existingCallback();
          this.apiReady.set(true);
        };
      }
      return;
    }

    const tag = document.createElement('script');
    tag.src = 'https://www.youtube.com/iframe_api';
    const firstScriptTag = document.getElementsByTagName('script')[0];
    firstScriptTag.parentNode?.insertBefore(tag, firstScriptTag);

    (window as any).onYouTubeIframeAPIReady = () => {
      this.apiReady.set(true);
    };
  }

  private initPlayer(): void {
    // Destroy existing player instance to prevent memory leaks
    if (this.player) {
      this.player.destroy();
      this.player = null;
    }

    // Ensure YT API is actually ready
    if (!(window as any).YT || !(window as any).YT.Player) {
      return;
    }

    // Ensure container element exists in DOM - use requestAnimationFrame for proper timing
    requestAnimationFrame(() => {
      const video = this.currentVideo();
      if (this.destroyed || !video || this.player) return;
      const playerElement = document.getElementById('youtube-player');
      if (!playerElement) {
        // Retry after next frame if element not found
        setTimeout(() => {
          if (!this.destroyed && !this.player && this.currentVideo() === video) {
            this.initPlayer();
          }
        }, 100);
        return;
      }

      try {
        // Determine start position: use restored state if available, otherwise random for first video
        const restored = untracked(() => this.restoredState());
        let startSeconds = 0;
        
        if (this.isFirstVideo) {
          if (restored) {
            if (restored.videoSkips > 0) {
              // Videos were skipped (e.g., bumpers) - start fresh
              startSeconds = 0;
            } else {
              // No skips - use restored position
              startSeconds = restored.position;
            }
          } else {
            startSeconds = this.getRandomStartTime();
          }
          
          // Clear restored state after using it
          if (restored) {
            this.queueService.clearRestoredState();
          }
        }

        this.firstVideoStartSeconds = startSeconds;

        const playerConfig: any = {
          videoId: video.id,
          width: '100%',
          height: '100%',
          host: 'https://www.youtube-nocookie.com',
          playerVars: {
            autoplay: 1,
            controls: 0,
            disablekb: 1,
            fs: 0,
            modestbranding: 1,
            rel: 0,
            iv_load_policy: 3,
            playsinline: 1,
            enablejsapi: 1,
            origin: window.location.origin,
            mute: 1,  // Silent behind the power-on static; the static-hide effect unmutes
            cc_load_policy: 0,  // Disable captions by default (0 = off, 1 = on if available)
            start: startSeconds,
          },
          events: {
            onReady: (event: any) => this.ngZone.run(() => this.onPlayerReady(event, video.id)),
            onStateChange: (event: any) => this.ngZone.run(() => this.onPlayerStateChange(event)),
            onAutoplayBlocked: (event: any) => this.ngZone.run(() => this.onAutoplayBlocked(event.target)),
            onError: (event: any) => this.ngZone.run(() => this.onPlayerError(event))
          }
        };

        this.player = new YT.Player('youtube-player', playerConfig);
      } catch (error) {
        // Silent fail
      }
    });
  }

  private onPlayerReady(event: any, initialId: string): void {
    this.playerReady = true;
    this.loadAttempts = 0;
    this.configurePlayer(event.target);
    this.setupAudioForPlatform(event.target);
    // A remote can retune while the YouTube iframe is still connecting.
    const current = this.currentVideo();
    if (current && current.id !== initialId) {
      const restored = this.restoredState();
      this.firstVideoStartSeconds = restored ? (restored.videoSkips ? 0 : restored.position) : this.getRandomStartTime();
      event.target.loadVideoById({videoId: current.id, startSeconds: this.firstVideoStartSeconds});
      if (restored) this.queueService.clearRestoredState();
    }
    this.startPlaybackWithRetries(event.target);
    this.checkPlayback();
  }

  private configurePlayer(player: any): void {
    player.getIframe().style.pointerEvents = 'none';
    player.setVolume(this.volumeLevel());

    // Force disable captions on player ready (overrides user's YouTube account preferences)
    this.hideCaptions(player);
  }

  /**
   * Turn off YouTube captions (cc_load_policy: 0 can't force them off).
   * The captions module can load a moment after playback starts, so repeat once shortly after.
   */
  private hideCaptions(player: any): void {
    const disable = () => {
      try {
        player.setOption?.('captions', 'track', {});
        player.unloadModule?.('captions');
        player.unloadModule?.('cc');
      } catch (e) {
        // Ignore errors if caption module not available
      }
    };
    disable();
    setTimeout(disable, 1000);
  }

  private setupAudioForPlatform(player: any): void {
    if (this.isUserMuted()) {
      player.mute();
    } else if (this.helpersService.isIOSDevice()) {
      this.setupIOSAudio(player);
    } else if (this.showChannelSwitchStatic()) {
      // Stay silent behind the power-on static; the static-hide effect unmutes
      player.mute();
    } else {
      player.unMute();
    }
  }

  private setupIOSAudio(player: any): void {
    player.mute();
    this.isAwaitingIOSUnmute = true;

    setTimeout(() => {
      if (this.isAwaitingIOSUnmute) {
        this.showUnmuteMessage.set(true);
      }
    }, 1000);
  }

  /**
   * Start playback and nudge it a few times if it hasn't started yet.
   * Only ever calls playVideo: reloading the clip here restarted it on slow TVs
   * that simply needed more than a few seconds to begin.
   */
  private startPlaybackWithRetries(player: any): void {
    player.playVideo();

    for (const delay of this.PLAYBACK_NUDGE_DELAYS_MS) {
      this.setNamedTimeout(`playbackNudge${delay}`, () => this.nudgePlayback(player), delay);
    }
  }

  /** Calls playVideo if the player is stuck before playing (unstarted, cued or paused) */
  private nudgePlayback(player: any): void {
    try {
      const state = player.getPlayerState();
      const stuck =
        state === YT.PlayerState.UNSTARTED ||
        state === YT.PlayerState.CUED ||
        state === YT.PlayerState.PAUSED;

      if (stuck && !this.videoPlayerControl.shouldPause()) {
        player.playVideo();
      }
    } catch (e) {
      // Player not ready yet - the next nudge will try again
    }
  }

  private unmuteIfNeeded(): void {
    if (this.isAwaitingIOSUnmute && this.player) {
      this.player.unMute();
      this.isAwaitingIOSUnmute = false;
      this.showUnmuteMessage.set(false);
    }
  }


  private onPlayerStateChange(event: any): void {
    const id = event.target?.getVideoData?.()?.video_id;
    if (!this.currentVideo() || (id && id !== this.currentVideo()?.id)) return;
    if (event.data === YT.PlayerState.PLAYING) {
      if (this.remote.paired()) this.playbackCheck.playing();
      this.playedCurrent = true;
      this.isVideoPlaying.set(true);
      // A song that starts without the static (the next song in the queue): its mask timer starts now.
      // Behind the static, the static-hide effect starts it instead.
      if (this.captionMask() && !this.showChannelSwitchStatic() && !this.timeouts.has('captionMask')) {
        this.scheduleCaptionMaskHide();
      }
      this.handlePlayingState(event.target);
    } else if (event.data === YT.PlayerState.PAUSED) {
      this.handlePausedState(event.target);
    } else if (event.data === YT.PlayerState.ENDED) {
      if (this.restartShortSharedClip(event.target)) {
        return;
      }
      this.playNextVideo();
    }
  }

  /**
   * The first video starts mid-song (100-160s in). A shared clip can be any YouTube video,
   * so it may be shorter than that and "end" right away without playing.
   * In that case play it once from the beginning instead of skipping it.
   */
  private restartShortSharedClip(player: any): boolean {
    const video = this.currentVideo();
    if (!video?.isShared || this.sharedClipRestarted || this.firstVideoStartSeconds <= 0) {
      return false;
    }

    const duration = Number(player.getDuration?.()) || 0;
    if (duration <= 0 || duration > this.firstVideoStartSeconds + 2) {
      return false;
    }

    this.sharedClipRestarted = true;
    player.loadVideoById({
      videoId: video.id,
      startSeconds: 0
    });
    return true;
  }

  /**
   * A shared clip arrives as a bare video ID. Once the player has loaded it,
   * take its title from YouTube so the overlays can show artist and song.
   */
  private fillSharedClipDetails(player: any): void {
    const video = this.currentVideo();
    if (!video?.isShared || video.artist || video.song || video.title) {
      return;
    }

    try {
      const data = player.getVideoData?.();
      if (!data?.title || (data.video_id && data.video_id !== video.id)) {
        return;
      }
      this.queueService.fillVideoDetails(video.id, {
        ...parseVideoTitle(data.title, this.currentChannel()),
        duration: Math.round(Number(player.getDuration?.()) || 0)
      });
    } catch (e) {
      // Title stays unknown - overlays just have nothing to show for this clip
    }
  }

  private handlePlayingState(player: any): void {
    this.loadAttempts = 0;

    // YouTube re-applies caption preferences on every loaded video, so turn them off once per video.
    // Not on every PLAYING event: that also fires after each buffering stall, and reloading
    // the captions module then made YouTube's captions flicker.
    // Only this call counts: the one in onPlayerReady runs before the first clip starts,
    // when YouTube hasn't loaded its captions yet (slow TVs especially).
    const videoId = this.currentVideo()?.id ?? null;
    if (this.captionsHiddenForVideoId !== videoId) {
      this.captionsHiddenForVideoId = videoId;
      this.hideCaptions(player);
    }

    // Must run before the overlays and year lookup are set up below
    this.fillSharedClipDetails(player);
    if (this.remote.enabled && this.currentVideo()?.isShared) {
      this.remote.update(this.clipMetadata(this.currentVideo()));
    }

    // Start periodic position updates for channel state persistence
    this.startPositionUpdates();

    if (this.isFirstVideo) {
      // Mark as no longer first video
      this.isFirstVideo = false;

      // Start overlays immediately since video already loaded at correct time
      if (!this.overlaysStarted) {
        this.initializeVideoOverlays();
      }
      return;
    }

    if (!this.overlaysStarted) {
      this.initializeVideoOverlays();
    }
  }

  /**
   * Start periodic position updates for channel state persistence.
   * Updates every 2 seconds to keep position current.
   */
  private startPositionUpdates(): void {
    // Clear any existing interval
    this.stopPositionUpdates();

    // Update position immediately
    this.updatePlaybackPosition();

    // Then update every 5 seconds (optimized for Android TV performance)
    this.positionUpdateInterval = window.setInterval(() => {
      this.updatePlaybackPosition();
    }, 5000);
  }

  /**
   * Stop periodic position updates.
   */
  private stopPositionUpdates(): void {
    if (this.positionUpdateInterval !== null) {
      clearInterval(this.positionUpdateInterval);
      this.positionUpdateInterval = null;
    }
  }

  /**
   * Update current playback position to QueueService.
   */
  private updatePlaybackPosition(): void {
    if (!this.player || !this.currentVideo()) return;

    try {
      const id = this.player.getVideoData?.()?.video_id;
      if (id && id !== this.currentVideo()?.id) return;
      const position = this.player.getCurrentTime();
      const duration = this.player.getDuration();

      if (position > 0 && duration > 0) {
        this.queueService.updatePlaybackPosition(position, duration);
        if (!this.videoPlayerControl.shouldPause()) this.heartbeat.sample();
      }
    } catch (e) {
      // Player may not be ready, ignore
    }
  }

  private handlePausedState(player: any): void {
    // Update position one last time when pausing
    this.updatePlaybackPosition();
    
    if (!this.videoPlayerControl.shouldPause() && this.remoteNotice() !== 'play') {
      player.playVideo();
      this.checkPlayback();
    }
  }

  private initializeVideoOverlays(): void {
    const video = this.currentVideo();
    const channel = this.currentChannel();

    if (video?.isBumper) {
      this.overlaysStarted = true;
      return;
    }

    this.clearPendingYearFetch();
    this.scheduleYearFetch(video, channel);
    this.scheduleOverlayStart();
  }

  private clearPendingYearFetch(): void {
    this.clearNamedTimeout('yearFetch');
  }

  private scheduleYearFetch(video: VideoItem | undefined, channel: Channel): void {
    if (!AUTO_FETCH_VIDEO_YEAR) {
      return;
    }

    if (!video || channel === Channel.LIVE || channel === Channel.SHOWS || video.isBumper) {
      return;
    }

    // Skip API call if year already exists (from DB)
    if (video.year) {
      return;
    }

    const searchTitle = video.artist && video.song
      ? `${video.artist} ${video.song}`
      : video.title || '';

    // Debounce year fetch to prevent spamming backend during rapid channel switching
    this.setNamedTimeout('yearFetch', () => {
      // Pass videoId so backend can store the year in DB automatically
      this.youtubeService.getVideoYear(searchTitle, video.id, video.artist, video.song).subscribe({
        next: (response) => {
          if (response.year) {
            video.year = response.year;
            // Year is automatically stored in DB by backend if DB mode is enabled
          }
        },
        error: (err) => {
          // Silent fail
        }
      });
    }, 3000);
  }

  private scheduleOverlayStart(): void {
    setTimeout(() => {
      this.startOverlayTimers();
      this.overlaysStarted = true;
    }, 500);
  }

  toggleMenu(): void {
    this.videoPlayerControl.toggleMenu();
  }

  private onPlayerError(event: any): void {
    if (!this.currentVideo() || this.destroyed) return;
    const reportedId = event.target?.getVideoData?.()?.video_id;
    if (reportedId && reportedId !== this.currentVideo()?.id) return;
    if (navigator.onLine === false) {
      this.wasOffline = true;
      return;
    }

    const currentVideo = this.currentVideo();

    // Error codes from YouTube IFrame API:
    // 2 - Invalid video ID
    // 5 - HTML5 player error
    // 100 - Video not found or private
    // 101, 150 - Video not available (embedding disabled, region restriction, etc.)

    const errorMessages: { [key: number]: string } = {
      2: 'Invalid video ID',
      5: 'HTML5 player error',
      100: 'Video not found or private',
      101: 'Video not available for playback',
      150: 'Video not available for playback'
    };

    const errorMsg = errorMessages[event.data] || 'Unknown error';

    // For errors 100, 101, 150 - video is definitely unavailable
    if ([100, 101, 150].includes(event.data)) {
      this.handleUnavailableVideo(event.data);
      return;
    }

    // For other errors (2, 5 - often the TV's player, not the video), retry once,
    // then skip without reporting: they don't prove the video is broken for everyone
    this.loadAttempts++;
    if (this.loadAttempts >= 2) {
      if (currentVideo) {
        this.skipToNextVideo(currentVideo);
      }
    } else {
      this.setNamedTimeout('playerRetry', () => {
        if (this.player && currentVideo && this.currentVideo() === currentVideo && navigator.onLine !== false) {
          this.player.loadVideoById({
            videoId: currentVideo.id
          });
        }
      }, 1000); // Wait 1 second before retry
    }
  }

  private handleUnavailableVideo(errorCode?: number): void {
    const currentVideo = this.currentVideo();
    const currentChannel = this.currentChannel();
    if (!currentVideo) return;

    // Shared clips come from a link, not from our database - skip without reporting
    if (currentVideo.isShared) {
      this.skipToNextVideo(currentVideo);
      return;
    }

    // Check if video is location-restricted (isLimited flag)
    // If so, just skip without marking as unavailable
    if (currentVideo.isLimited) {
      this.skipToNextVideo(currentVideo);
      return;
    }

    // Don't mark as unavailable if it's from a custom playlist (localStorage)
    // Just skip to next video without marking in database
    if (currentVideo.playlistId) {
      const customPlaylistIds = this.customPlaylistService.getPlaylistIds(currentChannel);
      if (customPlaylistIds.includes(currentVideo.playlistId)) {
        this.skipToNextVideo(currentVideo);
        return;
      }
    }

    // Mark video as unavailable in queue service; service guards backend writes in dev
    this.queueService.markVideoAsUnavailable(currentVideo.id, errorCode);

    // Load next video immediately
    this.loadNextVideoAfterRemoval();
  }

  private skipToNextVideo(videoToRemove: VideoItem): void {
    // Remove from queue locally only (without backend notification)
    // Used for limited videos or custom playlist videos
    this.queueService.removeVideoLocally(videoToRemove.id);
    this.loadNextVideoAfterRemoval();
  }

  private loadNextVideoAfterRemoval(): void {
    this.loadAttempts = 0;
    this.showCaptionMask();
  }

  private async playNextVideo(): Promise<void> {
    // When manually advancing, save state pointing to the NEXT video with current elapsed time
    // This prevents switchChannel() from overriding with wrong state
    const currentVideo = this.currentVideo();
    const playerPosition = this.player?.getCurrentTime() || 0;
    
    if (currentVideo && playerPosition > 0) {
      this.queueService.saveStateForNextVideo(playerPosition);
    }

    this.clearTimeouts();
    this.overlaysStarted = false; // Reset for next video
    // isFirstVideo is already false at this point (set in effect)
    this.showCaptionMask();
    // The currentVideo effect owns loading. A late refill must never restart another channel.
    await this.queueService.nextVideo();
  }

  private startOverlayTimers(): void {
    this.clearTimeouts();

    if (!this.player) return;

    const currentVideo = this.currentVideo();
    const upcomingVideo = this.upcomingVideo();

    if (currentVideo?.isBumper) {
      return;
    }

    const duration = this.player.getDuration();
    const currentTime = this.player.getCurrentTime();
    const remainingTime = duration - currentTime;
    const startedFromMiddle = currentTime > 100;

    if (!startedFromMiddle) {
      this.scheduleFirstPlayingNowOverlay();
    }

    if (remainingTime > 60) {
      this.scheduleSecondPlayingNowOverlay(remainingTime, upcomingVideo);
    }
  }

  private scheduleFirstPlayingNowOverlay(): void {
    const timeout = window.setTimeout(() => {
      this.showOverlay('playingNow', 10000);
    }, 10000);

    this.overlayTimeouts.push(timeout);
  }

  private scheduleSecondPlayingNowOverlay(remainingTime: number, upcomingVideo: VideoItem | undefined): void {
    const showBeforeEnd = (remainingTime - 50) * 1000;

    const timeout = window.setTimeout(() => {
      this.showOverlay('playingNow', 20000, () => {
        if (!upcomingVideo?.isBumper) {
          this.schedulePlayingNextOverlay();
        }
      });
    }, showBeforeEnd);

    this.overlayTimeouts.push(timeout);
  }

  private schedulePlayingNextOverlay(): void {
    const timeout = window.setTimeout(() => {
      this.showOverlay('playingNext', 10000);
    }, 5000);

    this.overlayTimeouts.push(timeout);
  }

  private showOverlay(type: 'playingNow' | 'playingNext', duration: number, callback?: () => void): void {
    // Show overlay
    this.overlayState.update(state => ({
      ...state,
      [type]: { visible: true, animating: false }
    }));

    const hideTimeout = window.setTimeout(() => {
      // Start hiding animation
      this.overlayState.update(state => ({
        ...state,
        [type]: { visible: true, animating: true }
      }));

      const completeTimeout = window.setTimeout(() => {
        // Complete hide
        this.overlayState.update(state => ({
          ...state,
          [type]: { visible: false, animating: false }
        }));
        callback?.();
      }, 500);

      this.overlayTimeouts.push(completeTimeout);
    }, duration);

    this.overlayTimeouts.push(hideTimeout);
  }

  private clearTimeouts(): void {
    this.overlayTimeouts.forEach(timeout => clearTimeout(timeout));
    this.overlayTimeouts = [];
    this.overlayState.set({
      playingNow: { visible: false, animating: false },
      playingNext: { visible: false, animating: false }
    });
  }
}
