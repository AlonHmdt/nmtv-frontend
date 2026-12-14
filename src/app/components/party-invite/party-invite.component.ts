import { ChangeDetectionStrategy, Component, input } from '@angular/core';

@Component({
  selector: 'app-party-invite',
  standalone: true,
  template: `
    @if (qr(); as source) { <img class="nmtv-qr" [src]="source" alt="Scan to join this party"> }
    <div><h2>Scan to join</h2><span>ROOM {{code()}}</span></div>
  `,
  styleUrl: './party-invite.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class PartyInviteComponent {
  readonly qr = input<string>();
  readonly code = input.required<string>();
}
