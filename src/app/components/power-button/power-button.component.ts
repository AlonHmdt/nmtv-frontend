import { Component, output, input, ChangeDetectionStrategy, ViewChild, ElementRef, signal, effect, untracked, ChangeDetectorRef, inject, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { OldTVEffect } from '../video-player/tv-static-effect';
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
  private cdr = inject(ChangeDetectorRef);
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
  @ViewChild('staticCanvas') staticCanvas?: ElementRef<HTMLCanvasElement>;

  private oldTVEffect: OldTVEffect | null = null;
  private effectTimeout: number | null = null;

  // Inputs/Outputs
  isLoading = input<boolean>(false);
  loadingProgress = input<number>(0); // 0-100 percentage
  isPoweredOn = input<boolean>(false);
  backendIsReady = input<boolean>(false);
  powerOn = output<void>();

  // Local state for animation
  isAnimating = signal(false);
  showLoadingContent = signal(false); // Start as false, will be set based on isLoading
  isFadingOut = signal(false);

  // Device type detection as signal for proper change detection
  protected readonly deviceType = signal<'androidtv' | 'desktop' | 'mobile'>('desktop');

  protected readonly tvLayout: boolean;
  protected readonly desktopLayout: boolean;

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
          this.isAnimating.set(false);
          this.showLoadingContent.set(false);
          this.isFadingOut.set(false);
        });
        this.cleanup();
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
    this.helpersService.stopStaticSound();
    this.cleanup();
  }

  private cleanup(): void {
    if (this.oldTVEffect) {
      this.oldTVEffect.destroy();
      this.oldTVEffect = null;
    }
    if (this.effectTimeout) {
      clearTimeout(this.effectTimeout);
      this.effectTimeout = null;
    }
  }

  handleEnterKey = (event: KeyboardEvent) => {
    if (event.code === 'Enter' && !this.isLoading() && !this.isPoweredOn()) {
      this.onPowerClick();
    }
  };

  isAndroidTV(): boolean {
    return this.helpersService.isAndroidTV();
  }

  onPowerClick(): void {
    if (this.isLoading()) {
      return;
    }

    // Clean up any existing effect and timeouts
    this.cleanup();

    // Start animation immediately
    this.isAnimating.set(true);

    // Play static sound effect
    this.helpersService.playStaticSound();

    // Start the power-on sequence
    // Small delay to ensure canvas is rendered
    setTimeout(() => {
      if (this.staticCanvas) {
        // Always create a fresh effect for consistent behavior with channelSwitch mode
        this.oldTVEffect = new OldTVEffect(this.staticCanvas.nativeElement, 'channelSwitch');
        this.oldTVEffect.start();

        // Emit power on event immediately so video starts loading
        this.powerOn.emit();

        // Hide the screen after the effect completes
        this.effectTimeout = window.setTimeout(() => {
          if (this.oldTVEffect) {
            this.oldTVEffect.stop();
          }
          // Stop static sound when effect ends
          this.helpersService.stopStaticSound();
          this.isAnimating.set(false);
          this.cdr.markForCheck();
        }, 1500);
      }
    }, 50);
  }

  trackProductHuntClick(): void {
    if (typeof (window as any).umami !== 'undefined') {
      (window as any).umami.track('product-hunt-click');
    }
  }
}