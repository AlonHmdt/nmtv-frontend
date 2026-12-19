import { RemoteService } from '../../remote/remote.service';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Component, inject, signal, ViewChild, ChangeDetectionStrategy, output, input, computed, OnInit, OnDestroy, effect } from '@angular/core';
import { PlaybackRemoteService } from '../../remote/playback-remote.service';
import { Router } from '@angular/router';
import { CommonModule } from '@angular/common';
import { YoutubeService } from '../../services/youtube.service';
import { QueueService } from '../../services/queue.service';
import { EasterEggService } from '../../services/easter-egg.service';
import { VideoPlayerControlService } from '../../services/video-player-control.service';
import { Channel, Channels, getNavigationChannels } from '../../models/video.model';
import { SettingsModalComponent } from '../settings-modal/settings-modal.component';
import { AboutModalComponent } from '../about-modal/about-modal.component';
import { InstallModalComponent } from '../install-modal/install-modal.component';
import { PartyInviteComponent } from '../party-invite/party-invite.component';
import { CopyFeedbackComponent, createCopyFeedback } from '../copy-feedback/copy-feedback.component';
import { PartyIntroComponent } from '../party-intro/party-intro.component';
import { SupportButtonComponent } from '../support-button/support-button.component';
import { TvQrModalComponent } from '../tv-qr-modal/tv-qr-modal.component';
import { HelpersService } from '../../services/helpers.service';
import { PwaService } from '../../services/pwa.service';
import { CustomPlaylistService } from '../../services/custom-playlist.service';
import { ModalStateService } from '../../services/modal-state.service';
import { ShareLinkService, ShareTarget } from '../../services/share-link.service';
import { environment } from '../../../environments/environment';
import { canInstallApk, isBackKey } from '../../utils/tv-platform.utils';

declare global {
  interface Window {
    umami?: {
      track: (eventName: string, eventData?: Record<string, any>) => void;
    };
  }
}

@Component({
  selector: 'app-channel-selector',
  standalone: true,
  imports: [CommonModule, SettingsModalComponent, AboutModalComponent, InstallModalComponent, SupportButtonComponent, TvQrModalComponent, PartyIntroComponent, PartyInviteComponent, CopyFeedbackComponent],
  templateUrl: './channel-selector.component.html',
  styleUrls: ['./channel-selector.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ChannelSelectorComponent implements OnInit, OnDestroy {
  readonly switching = input(false);
  readonly phone = inject(RemoteService);
  readonly specialChannel = Channel.SPECIAL;
  readonly partyEnabled = environment.partyMode;
  private router = inject(Router);
  partyRemote = input(false);
  partyShareTarget = input<ShareTarget | null>(null);
  canShuffle = input(false);
  partyQr = input<string>();
  partyCode = input('');
  partyLobby = input(false);
  partyCaptions = input(false);
  partyPlaybackRecovery = input(false);
  readonly partyKeys = [
    { label:'Shuffle options', icon:'🔀' },
    { label:'Exit PARTY MODE', icon:'🚪' },
  ];
  partyKeyDisabled(label:string) {
    return (label === 'Shuffle options' && !this.canShuffle()) ||
      (this.partyLobby() && label !== 'Exit PARTY MODE');
  }
  partyCommand = output<string>();
  command(action:string) {
    this.videoPlayerControl.setMenuOpen(false);
    this.partyCommand.emit(action);
  }
  openParty() {
    this.videoPlayerControl.setMenuOpen(false);
    void this.router.navigateByUrl('/party/host', {state:{partyEnter:true, partyChannels:this.intro?.selected()}});
  }
  private queueService = inject(QueueService);
  private helpersService = inject(HelpersService);
  private pwaService = inject(PwaService);
  public easterEggService = inject(EasterEggService);
  private videoPlayerControl = inject(VideoPlayerControlService);
  private customPlaylistService = inject(CustomPlaylistService);
  private modalState = inject(ModalStateService);
  private youtubeService = inject(YoutubeService); // Inject YoutubeService
  private shareLinkService = inject(ShareLinkService);

  private readonly copyFeedback = createCopyFeedback();
  readonly shareCopied = this.copyFeedback.visible;
  private shareQrLoading = false;

  public isSpecialChannelEnabled = signal(false); // Change to signal

  @ViewChild(SettingsModalComponent) settingsModal?: SettingsModalComponent;
  @ViewChild(AboutModalComponent) aboutModal?: AboutModalComponent;
  @ViewChild(InstallModalComponent) installModal?: InstallModalComponent;
  @ViewChild(TvQrModalComponent) tvQrModal?: TvQrModalComponent;

  powerOff = output<void>();
  menuStateChange = output<boolean>(); // Emit menu open/close state

  // Use service signal for menu state
  isMenuOpen = this.videoPlayerControl.isMenuOpen;

  currentChannel = this.queueService.currentChannel;
  oldTVEnabled = this.queueService.oldTVEnabled;
  private readonly playback = inject(PlaybackRemoteService);
  isFullscreen = this.playback.fullscreen;

  // Umami tracking helper
  private track(eventName: string, eventData?: Record<string, any>): void {
    if (typeof window !== 'undefined' && window.umami) {
      window.umami.track(eventName, eventData);
    }
  }

  // Filter channels - exclude easter egg channels and special channel (special has its own slot)
  channels = computed(() => {
    return getNavigationChannels(this.isSpecialChannelEnabled()).filter(ch => ch.id !== Channel.SPECIAL);
  });

  // Easter egg state for NOA channel
  isNoaChannelReady = this.easterEggService.isNoaChannelReady;
  isLoadingNoa = this.easterEggService.isLoadingNoa;

  // Focus management for arrow key navigation
  private focusableElements: HTMLElement[] = [];
  private currentFocusIndex = 0;

  // Flag video tracking
  private stereoClickCount = 0;
  private stereoClickTimeout: number | null = null;

  showInstallButton = computed(() => {
    // Hidden in our Android TV app (already installed). In TV browsers, shown only where
    // the APK can be installed (Fire TV / Android TV); Samsung and LG can't install it.
    if (this.helpersService.isAndroidApp()) return false;
    if (this.helpersService.isTvBrowser()) return canInstallApk(this.helpersService.getTvPlatform());
    return true;
  });

  isTV(): boolean {
    return this.helpersService.isTV();
  }

  @ViewChild(PartyIntroComponent) intro?: PartyIntroComponent;
  readonly showPhone = this.phone.enabled && (this.isTV() || !navigator.maxTouchPoints);

  openIntro() {
    if (this.partyRemote() || !this.partyEnabled || this.modalState.isAnyModalOpen() || this.phone.pairingOpen()) return;
    if (!this.intro) return;
    this.intro.showModal();
    this.syncChannels(this.intro.selected());
  }

  syncChannels(partyChannels: string[]) {
    this.phone.update({mode:'intro', partyChannels});
  }

  closeIntro() {
    if (this.phone.state().mode === 'intro') this.phone.update({mode:'remote'});
  }

  constructor() {
    this.playback.allowed.pipe(takeUntilDestroyed()).subscribe(() => {
      if (this.isMenuOpen()) this.toggleMenu();
    });
    this.phone.commands.pipe(takeUntilDestroyed()).subscribe(({action, value}) => {
      // A TV menu would cover the playback prompt and consume the user's Enter key.
      if (this.isMenuOpen() && !this.phone.pairingOpen() &&
          ['fullscreen', 'volumeUp', 'volumeDown', 'mute', 'partyIntro', 'partyStart'].includes(action)) {
        this.videoPlayerControl.setMenuOpen(false);
      }
      if (this.partyRemote() || !this.partyEnabled) return;
      if (action === 'partyIntro') this.openIntro();
      if (this.phone.state().mode !== 'intro') return;
      if (action === 'partyToggle' && value) this.intro?.toggle(value);
      if (action === 'partyCancel') this.intro?.close();
      if (action === 'partyEnter') {
        this.intro?.close();
        this.openParty();
      }
    });

    // Update focusable elements when special channel visibility changes
    effect(() => {
      // If menu is open, update focusable elements
      if (this.isMenuOpen()) {
        setTimeout(() => {
          this.updateFocusableElements();
        }, 100);
      }
    });

    // Handle menu open/close focus management
    effect(() => {
      const isOpen = this.isMenuOpen();
      // Emit state change for parent components
      this.menuStateChange.emit(isOpen);

      if (isOpen) {
        setTimeout(() => {
          this.updateFocusableElements();
          // Focus first element
          if (this.focusableElements.length > 0) {
            this.focusableElements[0]?.focus();
          }
        }, 100); // Small delay to ensure DOM is updated
      } else {
        // When menu closes, blur any focused element so arrow keys work for channel navigation
        if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement && !document.activeElement.closest('dialog')) {
          document.activeElement.blur();
        }
      }
    });
  }

  private readonly onRemoteKey = this.handleKeyPress.bind(this);

  ngOnInit(): void {
    // Listen for Space key to toggle menu
    window.addEventListener('keydown', this.onRemoteKey);
    this.checkSpecialEvent();
  }

  private checkSpecialEvent(): void {
    // Use the special event data already fetched by the home component
    // instead of making another backend request
    const specialEventData = this.youtubeService.specialEventData();
    if (specialEventData && specialEventData.enabled) {
      this.isSpecialChannelEnabled.set(true);
    }
  }

  ngOnDestroy(): void {
    window.removeEventListener('keydown', this.onRemoteKey);
  }

  private handleKeyPress(event: KeyboardEvent): void {
    if (this.phone.pairingOpen() || event.defaultPrevented) return;
    const intro = document.querySelector<HTMLDialogElement>('dialog.party-intro[open]');
    if (intro) {
      if (isBackKey(event)) { event.preventDefault(); intro.close(); }
      else if (event.key.startsWith('Arrow')) {
        event.preventDefault();
        this.intro?.move(event.key);
      } else if (event.key === 'Enter' && event.target === document) {
        (document.activeElement as HTMLElement)?.click();
      }
      return;
    }
    if (this.modalState.isAnyModalOpen() || (this.partyRemote() && !this.isMenuOpen())) return;
    if (this.partyRemote()) event.stopImmediatePropagation();
    // Escape, or the Back button of a TV remote (Android TV app, Samsung, LG)
    if (isBackKey(event)) {
      event.preventDefault();
      if (this.isMenuOpen()) {
        // Close menu if open, and drop focus from its (now hidden) buttons
        this.toggleMenu();
        if (document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
      } else {
        // Power off the app if menu is closed and no modals are open
        this.turnOff();
      }
      return;
    }

    // Toggle menu with Space key (only if not in a modal or input field)
    if ((event.code === 'Space' || event.key === ' ' || event.keyCode === 32) && !this.isInInputField(event.target as HTMLElement)) {
      event.preventDefault();
      this.toggleMenu();
      return;
    }

    // Handle arrow keys and Enter when menu is open
    if (this.isMenuOpen()) {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        this.focusDown();
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        this.focusUp();
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        this.focusRight();
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        this.focusLeft();
      } else if (event.key === 'Enter') {
        event.preventDefault();
        this.activateFocusedElement();
      }
    }
  }

  private isInInputField(element: HTMLElement): boolean {
    // Don't trigger Space toggle if user is typing in an input/textarea
    return element.tagName === 'INPUT' || element.tagName === 'TEXTAREA';
  }

  private updateFocusableElements(): void {
    // Get all focusable elements in the menu (buttons, img, span with tabindex="0")
    const menuElement = document.querySelector('.side-menu');
    if (!menuElement) return;

    this.focusableElements = Array.from(
      menuElement.querySelectorAll<HTMLElement>('[tabindex="0"]')
    ).filter(element => element.getClientRects().length > 0);
    this.currentFocusIndex = 0;
  }

  private getElementPosition(element: HTMLElement): { top: number; left: number; width: number; height: number } {
    const rect = element.getBoundingClientRect();
    return {
      top: rect.top,
      left: rect.left,
      width: rect.width,
      height: rect.height
    };
  }

  private groupElementsIntoRows(): HTMLElement[][] {
    // Group elements into rows based on their vertical position
    const rows: HTMLElement[][] = [];
    const rowThreshold = 30; // Elements within 30px vertically are considered same row (increased for header elements)

    for (const element of this.focusableElements) {
      const pos = this.getElementPosition(element);

      // Find existing row with similar top position
      let foundRow = false;
      for (const row of rows) {
        const rowPos = this.getElementPosition(row[0]);
        if (Math.abs(pos.top - rowPos.top) < rowThreshold) {
          row.push(element);
          foundRow = true;
          break;
        }
      }

      // Create new row if not found
      if (!foundRow) {
        rows.push([element]);
      }
    }

    // Sort elements within each row by left position
    rows.forEach(row => {
      row.sort((a, b) => {
        const posA = this.getElementPosition(a);
        const posB = this.getElementPosition(b);
        return posA.left - posB.left;
      });
    });

    // Sort rows by top position
    rows.sort((a, b) => {
      const posA = this.getElementPosition(a[0]);
      const posB = this.getElementPosition(b[0]);
      return posA.top - posB.top;
    });

    return rows;
  }

  private findElementInRows(rows: HTMLElement[][], element: HTMLElement): { rowIndex: number; colIndex: number } | null {
    for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
      const colIndex = rows[rowIndex].indexOf(element);
      if (colIndex !== -1) {
        return { rowIndex, colIndex };
      }
    }
    return null;
  }

  private focusDown(): void {
    if (this.focusableElements.length === 0) return;

    const currentElement = this.focusableElements[this.currentFocusIndex];
    const rows = this.groupElementsIntoRows();
    const position = this.findElementInRows(rows, currentElement);

    if (!position) return;

    // Try to move to next row, same column
    if (position.rowIndex < rows.length - 1) {
      const nextRow = rows[position.rowIndex + 1];
      // Try same column, or closest column if row is shorter
      const targetCol = Math.min(position.colIndex, nextRow.length - 1);
      const targetElement = nextRow[targetCol];

      this.currentFocusIndex = this.focusableElements.indexOf(targetElement);
      this.focusableElements[this.currentFocusIndex]?.focus();
    }
  }

  private focusUp(): void {
    if (this.focusableElements.length === 0) return;

    const currentElement = this.focusableElements[this.currentFocusIndex];
    const rows = this.groupElementsIntoRows();
    const position = this.findElementInRows(rows, currentElement);

    if (!position) return;

    // Try to move to previous row, same column
    if (position.rowIndex > 0) {
      const prevRow = rows[position.rowIndex - 1];
      // Try same column, or closest column if row is shorter
      const targetCol = Math.min(position.colIndex, prevRow.length - 1);
      const targetElement = prevRow[targetCol];

      this.currentFocusIndex = this.focusableElements.indexOf(targetElement);
      this.focusableElements[this.currentFocusIndex]?.focus();
    }
  }

  private focusRight(): void {
    if (this.focusableElements.length === 0) return;

    const currentElement = this.focusableElements[this.currentFocusIndex];
    const rows = this.groupElementsIntoRows();
    const position = this.findElementInRows(rows, currentElement);

    if (!position) return;

    const currentRow = rows[position.rowIndex];

    // Move to next element in same row
    if (position.colIndex < currentRow.length - 1) {
      const targetElement = currentRow[position.colIndex + 1];
      this.currentFocusIndex = this.focusableElements.indexOf(targetElement);
      this.focusableElements[this.currentFocusIndex]?.focus();
    }
  }

  private focusLeft(): void {
    if (this.focusableElements.length === 0) return;

    const currentElement = this.focusableElements[this.currentFocusIndex];
    const rows = this.groupElementsIntoRows();
    const position = this.findElementInRows(rows, currentElement);

    if (!position) return;

    const currentRow = rows[position.rowIndex];

    // Move to previous element in same row
    if (position.colIndex > 0) {
      const targetElement = currentRow[position.colIndex - 1];
      this.currentFocusIndex = this.focusableElements.indexOf(targetElement);
      this.focusableElements[this.currentFocusIndex]?.focus();
    }
  }

  private activateFocusedElement(): void {
    if (this.focusableElements.length === 0) return;

    const focusedElement = this.focusableElements[this.currentFocusIndex];
    if (focusedElement) {
      focusedElement.click();
    }
  }

  shouldShowFullScreen(): boolean {
    return this.playback.canFullscreen();
  }

  toggleMenu(): void {
    this.videoPlayerControl.toggleMenu();
  }

  async selectChannel(channel: Channel): Promise<void> {
    // Prevent selecting NOA channel if it's not ready yet
    if (channel === Channel.NOA && !this.isNoaChannelReady()) {
      return;
    }

    if (channel !== this.currentChannel()) {
      // Track channel selection
      this.track('Channel Selected', { channel });

      // Request channel switch through service with static effect
      this.videoPlayerControl.requestChannelSwitch(channel, true);
    }
    this.videoPlayerControl.setMenuOpen(false);

    // Blur focused element so arrow keys work for channel navigation
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  }

  isActive(channel: Channel): boolean {
    return channel === this.currentChannel();
  }

  openSettings(): void {
    this.track('Settings Opened');

    this.videoPlayerControl.setMenuOpen(false);
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    this.settingsModal?.open();
  }

  openAbout(): void {
    this.track('About Opened');

    this.videoPlayerControl.setMenuOpen(false);
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    this.aboutModal?.open();
  }

  turnOff(): void {
    this.track('Power Off');

    // Keep a paired APK awake on the power screen during standby.
    if (this.helpersService.isAndroidTV() && !this.phone.paired()) {
      // Call Android native method to close app
      if ((window as any).AndroidInterface && (window as any).AndroidInterface.closeApp) {
        (window as any).AndroidInterface.closeApp();
      }
      return;
    }

    // On web, just power off the TV effect
    this.videoPlayerControl.setMenuOpen(false);
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    void this.playback.exitFullscreen();
    this.powerOff.emit();
  }

  toggleOldTV(): void {
    const newValue = !this.queueService.oldTVEnabled();
    this.track('VCR Mode Toggled', { enabled: newValue });

    this.queueService.oldTVEnabled.update(v => !v);
  }

  toggleFullscreen(): void {
    this.track('Fullscreen Toggled', { entering: !this.isFullscreen() });
    this.playback.toggleFullscreen();
  }

  installApp(): void {
    this.track('Install App Clicked');
    this.installModal?.open();
  }

  openSupportQr(): void {
    this.tvQrModal?.open({
      title: 'Support NMTV',
      instruction: 'Scan with your phone to buy me a coffee.',
      url: 'buymeacoffee.com/alonhmdt',
      qr: '/images/qr-code.png'
    });
  }

  /** Shares a link to the current channel and the clip playing on it */
  async shareApp(): Promise<void> {
    // The service reports the analytics event, including the outcome
    const target = this.partyShareTarget();
    if (this.partyRemote() && !target) return;
    if (this.isTV()) {
      await this.openShareQr(target ?? undefined);
      return;
    }

    const result = await this.shareLinkService.share('menu', target ?? undefined);

    if (result === 'copied') this.copyFeedback.show();
  }

  private async openShareQr(target?: ShareTarget): Promise<void> {
    if (this.shareQrLoading) return;
    this.shareQrLoading = true;
    const url = this.shareLinkService.getShareUrlFor(target);
    let qr: string | undefined;
    try {
      const { default: qrCode } = await import('qrcode');
      qr = await qrCode.toDataURL(url, { width: 240, margin: 4 });
    } catch {
      // The link is still available if QR rendering fails.
    } finally {
      this.shareQrLoading = false;
    }

    if (!this.isMenuOpen() || this.modalState.isAnyModalOpen()) return;
    this.track('Share QR Opened', { source: 'menu' });
    this.tvQrModal?.open({
      title: 'Share what’s playing',
      instruction: qr ? 'Scan with your phone to open this link.' : 'Open this link on your phone.',
      url,
      qr
    });
  }

  onSpecialChannelClick(): void {
    this.track('Special Channel Clicked');
    this.selectChannel(Channel.SPECIAL);
  }

  getSpecialEventLabel(): string {
    const specialEventData = this.youtubeService.specialEventData();
    return specialEventData?.label || 'SPECIAL EVENT';
  }

  getSpecialEventIcon1(): string {
    const specialEventData = this.youtubeService.specialEventData();
    return specialEventData?.icon1 || '';
  }

  getSpecialEventIcon2(): string {
    const specialEventData = this.youtubeService.specialEventData();
    return specialEventData?.icon2 || '';
  }

  onLogoClick(): void {
    this.track('Logo Clicked');

    // If easter egg is unlocked, clicking logo switches to NOA channel
    if (this.easterEggService.isUnlocked()) {
      this.selectChannel(Channel.NOA);
    } else {
      // Otherwise handle click for potential unlock
      this.easterEggService.handleLogoClick();
    }
  }

  // Flag video feature - click 5 times on "STEREO SOUND" text
  onStereoClick(): void {
    this.stereoClickCount++;

    // Reset timeout on each click
    if (this.stereoClickTimeout) {
      clearTimeout(this.stereoClickTimeout);
    }

    // Reset counter after 2 seconds of inactivity
    this.stereoClickTimeout = window.setTimeout(() => {
      this.resetStereoClickCount();
    }, 2000);

    // If 5 clicks reached, flag the video
    if (this.stereoClickCount >= 5) {
      this.track('Video Flagged', { videoId: this.queueService.currentVideo()?.id });
      this.flagCurrentVideo();
    }
  }

  private resetStereoClickCount(): void {
    this.stereoClickCount = 0;
    if (this.stereoClickTimeout) {
      clearTimeout(this.stereoClickTimeout);
      this.stereoClickTimeout = null;
    }
  }

  private async flagCurrentVideo(): Promise<void> {
    const video = this.queueService.currentVideo();
    const currentChannel = this.queueService.currentChannel();

    if (!video || video.isBumper) {
      this.resetStereoClickCount();
      return;
    }

    // Don't allow flagging videos from custom playlists (localStorage)
    if (video.playlistId) {
      const customPlaylistIds = this.customPlaylistService.getPlaylistIds(currentChannel);
      if (customPlaylistIds.includes(video.playlistId)) {
        this.resetStereoClickCount();
        return;
      }
    }

    try {
      const response = await fetch(`${environment.backendUrl}/videos/${video.id}/flag`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        }
      });

      if (response.ok) {
        // Skip to next video
        await this.queueService.nextVideo();
      } else {
        // Still skip to next video even if backend fails
        await this.queueService.nextVideo();
      }
    } catch (error) {
      // Still skip to next video even if request fails
      await this.queueService.nextVideo();
    } finally {
      this.resetStereoClickCount();
    }
  }
}
