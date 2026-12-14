import { Component, inject, input, ChangeDetectionStrategy } from '@angular/core';
import { HelpersService } from '../../services/helpers.service';
import { ShareLinkService, ShareTarget } from '../../services/share-link.service';
import { CopyFeedbackComponent, createCopyFeedback } from '../copy-feedback/copy-feedback.component';

@Component({
  selector: 'app-share-corner',
  standalone: true,
  imports: [CopyFeedbackComponent],
  templateUrl: './share-corner.component.html',
  styleUrl: '../../../styles/corner-action.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ShareCornerComponent {
  private helpersService = inject(HelpersService);
  private shareLinkService = inject(ShareLinkService);

  readonly target = input<ShareTarget>();
  readonly visible = !this.helpersService.isTV();

  private readonly copyFeedback = createCopyFeedback();
  readonly copied = this.copyFeedback.visible;

  async onClick(): Promise<void> {
    // The service reports the analytics event, including the outcome
    const result = await this.shareLinkService.share('corner', this.target());

    if (result === 'copied') this.copyFeedback.show();
  }
}
