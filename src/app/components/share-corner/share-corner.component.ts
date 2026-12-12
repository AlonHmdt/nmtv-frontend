import { Component, inject, input, signal, ChangeDetectionStrategy, OnDestroy } from '@angular/core';
import { HelpersService } from '../../services/helpers.service';
import { ShareLinkService, ShareTarget } from '../../services/share-link.service';

@Component({
  selector: 'app-share-corner',
  standalone: true,
  templateUrl: './share-corner.component.html',
  styleUrl: '../../../styles/corner-action.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ShareCornerComponent implements OnDestroy {
  private helpersService = inject(HelpersService);
  private shareLinkService = inject(ShareLinkService);

  readonly target = input<ShareTarget>();
  readonly visible = !this.helpersService.isTV();

  // Briefly true after the link was copied, so the corner can confirm it
  readonly copied = signal(false);
  private copiedTimeout: number | null = null;

  async onClick(): Promise<void> {
    // The service reports the analytics event, including the outcome
    const result = await this.shareLinkService.share('corner', this.target());

    if (result === 'copied') {
      this.copied.set(true);
      this.clearCopiedTimeout();
      this.copiedTimeout = window.setTimeout(() => this.copied.set(false), 2000);
    }
  }

  ngOnDestroy(): void {
    this.clearCopiedTimeout();
  }

  private clearCopiedTimeout(): void {
    if (this.copiedTimeout !== null) {
      clearTimeout(this.copiedTimeout);
      this.copiedTimeout = null;
    }
  }
}
