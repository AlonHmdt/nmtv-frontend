import { ChangeDetectionStrategy, Component, input } from '@angular/core';

@Component({
  selector: 'app-party-invite-details',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (qr(); as source) {
      <p>Scan this code to join the party.</p>
      <img class="nmtv-qr" [src]="source" alt="Scan to join the party">
    }
    @if (code() || url()) {
      <div class="join-details">
        @if (code(); as room) { <div class="room">Room <strong dir="ltr">{{room}}</strong></div> }
        @if (url(); as link) { <a [href]="link" dir="ltr" target="_blank" rel="noreferrer">{{link}}</a> }
        @if (qr(); as source) { <a [href]="source" download="nmtv-party.png">Save QR</a> }
      </div>
    }
  `,
  styles: [`
    :host { display: grid; justify-items: center; gap: 13px; min-width: 0; }
    p { margin: 0; color: #ccc; font-size: 13px; line-height: 1.45; }
    img { width: min(100%, 29vh, 190px); }
    .join-details {
      display: grid; justify-items: center; gap: 7px; width: 100%; min-width: 0;
      padding: 10px; background: #151515; border: 1px solid #3b3b3b; border-radius: 8px;
    }
    .room { font: 11px 'Roboto Mono', monospace; text-transform: uppercase; letter-spacing: .08em; color: #eee; }
    .room strong { margin-inline-start: 4px; font-size: 16px; letter-spacing: .15em; }
    a { max-width: 100%; font: 11px/1.4 'Roboto Mono', monospace; color: #e0d9c7; overflow-wrap: anywhere; }
  `],
})
export class PartyInviteDetailsComponent {
  readonly qr = input<string>();
  readonly url = input<string>();
  readonly code = input<string>();
}
