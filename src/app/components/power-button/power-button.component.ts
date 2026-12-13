import { Component, output, input, ChangeDetectionStrategy, ViewChild, ElementRef, signal, effect, untracked, inject, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HelpersService } from '../../services/helpers.service';
import { ShareLinkService } from '../../services/share-link.service';
import { SupportersService } from '../../services/supporters.service';
import { APP_VERSION } from '../../app-version';

@Component({
  selector: 'app-power-button',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './power-button.component.html',
  styleUrls: ['./power-button.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class PowerButtonComponent {
  private helpersService = inject(HelpersService);
  private shareLinkService = inject(ShareLinkService);
  private supportersService = inject(SupportersService);

  protected readonly appVersion = APP_VERSION;

  // A different supporter is thanked on each visit
  protected readonly thankedSupporter = this.supportersService.pickRandom();

  // Notice for visitors who arrived through a shared clip link
  protected readonly sharedClipNotice = computed(() =>
    this.shareLinkService.sharedClipPending() ? 'Someone taped this one for you' : null
  );

  // Inputs/Outputs
  isLoading = input<boolean>(false);
  loadingProgress = input<number>(0); // 0-100 percentage
  isPoweredOn = input<boolean>(false);
  backendIsReady = input<boolean>(false);
  powerOn = output<void>();
  remoteEnabled = input(false);
  remoteOpen = input(false);
  remoteConnected = input(false);
  remoteRequested = output<void>();
  @ViewChild('phoneRemote') private phoneRemote?: ElementRef<HTMLButtonElement>;
  @ViewChild('powerButton') private powerButton?: ElementRef<HTMLButtonElement>;

  // Local state for animation
  showLoadingContent = signal(false); // Start as false, will be set based on isLoading
  isFadingOut = signal(false);

  // Device type detection as signal for proper change detection
  protected readonly deviceType = signal<'androidtv' | 'desktop' | 'mobile'>('desktop');
  protected readonly desktopLayout: boolean;
  protected readonly tvLayout: boolean;
  protected readonly showRemote = computed(() => this.remoteEnabled() &&
    (this.tvLayout ||
      (this.deviceType() === 'desktop' && !navigator.maxTouchPoints)));

  constructor() {
    // Set device type detection immediately
    this.deviceType.set(this.helpersService.getDeviceType());
    this.tvLayout = this.deviceType() === 'androidtv' || this.helpersService.isTvBrowser();
    this.desktopLayout = this.deviceType() === 'desktop' && !this.tvLayout;

    // Reset animation state when powered off
    effect(() => {
      const poweredOn = this.isPoweredOn();

      if (!poweredOn) {
        untracked(() => {
          this.showLoadingContent.set(false);
          this.isFadingOut.set(false);
        });
      }
    });

    // Handle loading state changes with fade-out
    effect(() => {
      const loading = this.isLoading();

      if (loading && !this.showLoadingContent()) {
        // Show loading content immediately when loading starts
        untracked(() => {
          this.showLoadingContent.set(true);
          this.isFadingOut.set(false);
        });
      } else if (!loading && this.showLoadingContent()) {
        // Start fade-out
        untracked(() => {
          this.isFadingOut.set(true);
        });

        // Hide content after fade-out completes
        setTimeout(() => {
          this.showLoadingContent.set(false);
          this.isFadingOut.set(false);
        }, 500); // Match CSS transition duration
      }
    });
  }

  ngOnInit(): void {
    // Listen for enter key press on desktop
    window.addEventListener('keydown', this.handleEnterKey);
  }

  ngOnDestroy(): void {
    window.removeEventListener('keydown', this.handleEnterKey);
  }

  handleEnterKey = (event: KeyboardEvent) => {
    if (this.remoteOpen() || this.isPoweredOn() || event.defaultPrevented) return;
    const remote = this.phoneRemote?.nativeElement;
    if (remote) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
        event.preventDefault();
        remote.focus();
        return;
      }
      if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
        event.preventDefault();
        this.powerButton?.nativeElement.focus();
        return;
      }
      // Android TV dispatches Select on document instead of the focused button.
      if (event.target === document && event.key === 'Enter' && document.activeElement === remote) {
        event.preventDefault();
        remote.click();
        return;
      }
      // Leave Enter to the focused button or link, including the donation link.
      if (event.target instanceof Element && event.target.closest('button, a')) return;
    }
    if (event.key === 'Enter' || event.code === 'Enter' || event.keyCode === 13) {
      this.onPowerClick();
    }
  };

  isAndroidTV(): boolean {
    return this.helpersService.isAndroidTV();
  }

  onPowerClick(): void {
    if (!this.isLoading() && !this.isPoweredOn()) {
      this.powerOn.emit();
    }
  }

  trackProductHuntClick(): void {
    if (typeof (window as any).umami !== 'undefined') {
      (window as any).umami.track('product-hunt-click');
    }
  }
}
