import { Component, inject, ChangeDetectionStrategy } from '@angular/core';
import { HelpersService } from '../../services/helpers.service';

@Component({
  selector: 'app-support-corner',
  standalone: true,
  templateUrl: './support-corner.component.html',
  styleUrl: '../../../styles/corner-action.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class SupportCornerComponent {
  private helpersService = inject(HelpersService);

  readonly url = 'https://buymeacoffee.com/alonhmdt';
  readonly visible = !this.helpersService.isTV();

  onClick(): void {
    if (typeof window !== 'undefined' && window.umami) {
      window.umami.track('Support Opened', { platform: 'web', source: 'corner' });
    }
  }
}
