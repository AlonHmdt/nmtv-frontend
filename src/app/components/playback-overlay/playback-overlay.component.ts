import { ChangeDetectionStrategy, Component, input } from '@angular/core';

@Component({
  selector: 'app-playback-overlay',
  standalone: true,
  templateUrl: './playback-overlay.component.html',
  styleUrl: './playback-overlay.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class PlaybackOverlayComponent {
  readonly captionMask = input.required<boolean>();
  readonly showUnmuteMessage = input.required<boolean>();
  readonly showVolumeIndicator = input.required<boolean>();
  readonly volumeLevel = input.required<number>();
  readonly blocks = Array.from({length: 20}, (_, index) => index);
}
