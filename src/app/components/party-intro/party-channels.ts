import { Component, input, output } from '@angular/core';
import { Channel, Channels } from '../../models/video.model';

export const partyIds = [Channel.ROCK, Channel.HIP_HOP, Channel.DECADE_2000S, Channel.DECADE_1990S, Channel.DECADE_1980S];

@Component({
  selector: 'app-party-channels',
  template: `
    <div class="heading">Pick your channels
      <output>{{ selected().length === 1 ? 'Keep one on' : selected().length + ' / ' + channels.length }}</output>
    </div>
    <div class="bank retro-inset-panel" role="group" aria-label="Party channels">
      @for (channel of channels; track channel.id) {
        <button type="button" class="retro-button nmtv-toggle-key"
          [attr.aria-pressed]="selected().includes(channel.id)"
          [attr.aria-disabled]="selected().length === 1 && selected().includes(channel.id)"
          (click)="toggle.emit(channel.id)">
          <span aria-hidden="true">{{ channel.icon }}</span>{{ channel.name }}
        </button>
      }
    </div>
  `,
  styleUrl: './party-channels.scss'
})
export class PartyChannels {
  readonly channels = Channels.filter(ch => partyIds.includes(ch.id));
  readonly selected = input.required<string[]>();
  readonly toggle = output<string>();
}
