import { Component, inject, input, output, ChangeDetectionStrategy } from '@angular/core';
import { HelpersService } from '../../services/helpers.service';

declare global {
  interface Window {
    umami?: {
      track: (eventName: string, eventData?: Record<string, any>) => void;
    };
  }
}

@Component({
  selector: 'app-support-button',
  standalone: true,
  templateUrl: './support-button.component.html',
  styleUrls: ['./support-button.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class SupportButtonComponent {
  readonly buttonTabIndex = input(0);
  readonly tvSupport = output<void>();
  private helpersService = inject(HelpersService);

  // Umami tracking helper
  private track(eventName: string, eventData?: Record<string, any>): void {
    if (typeof window !== 'undefined' && window.umami) {
      window.umami.track(eventName, eventData);
    }
  }

  /** TVs show a QR code in a modal instead of opening a new browser tab. */
  isTV(): boolean {
    return this.helpersService.isTV();
  }

  openSupport(): void {
    this.track('Support Opened', { platform: this.helpersService.isAndroidTV() ? 'androidtv' : 'web', source: 'menu' });

    if (this.isTV()) {
      this.tvSupport.emit();
    } else {
      window.open('https://buymeacoffee.com/alonhmdt', '_blank');
    }
  }
}
