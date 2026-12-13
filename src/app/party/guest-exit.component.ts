import { Component, output } from '@angular/core';

@Component({
  selector: 'app-guest-exit',
  template: `
    <button class="leave" aria-haspopup="dialog" (click)="confirmation.showModal()">
      <i class="bi bi-box-arrow-right" aria-hidden="true"></i>Leave party
    </button>
    <dialog #confirmation class="vintage-texture-bg" aria-labelledby="leave-title" aria-describedby="leave-description">
      <h2 id="leave-title">Leave the party?</h2>
      <p id="leave-description">You’ll return to the power screen.<br>The party will keep going.</p>
      <div>
        <button class="retro-button" autofocus (click)="confirmation.close()">Stay</button>
        <button class="retro-button" (click)="confirmation.close(); confirmed.emit()">Leave party</button>
      </div>
    </dialog>
  `,
  styles: [`
    :host { display:block; }
    @media(max-width:650px) {
      /* Use the space reserved for the corner actions, below the scrolling ballot. */
      :host { margin-top:calc(6px - clamp(9px,1.4dvh,14px)); }
    }
    .leave {
      display:flex; align-items:center; justify-content:center; gap:8px; margin:auto;
      min-height:44px; background:none; border:0; color:#999; cursor:pointer;
      font:600 12px 'Roboto Mono',monospace;
    }
    i { font-size:17px; }
    button:focus-visible { outline:2px solid #ddd; outline-offset:2px; }
    dialog {
      margin:auto; box-sizing:border-box; text-align:center; width:min(346px,calc(100% - 44px));
      color:#eee; border:5px solid #181818; border-radius:23px; padding:25px 19px 22px;
      box-shadow:inset 1px 2px 2px #ffffff26,0 16px 42px #000a; font-family:'Roboto Mono',monospace;
    }
    dialog::backdrop { background:#030303b8; }
    h2 { font-size:21px; margin:0 0 14px; }
    p { font-size:13px; line-height:1.65; color:#c8c8c8; margin:0 0 22px; }
    div { display:flex; gap:11px; }
    dialog button {
      flex:1; min-height:49px; font:700 12px 'Roboto Mono',monospace; color:#eee; text-transform:uppercase;
    }
    dialog button:last-child {
      background:linear-gradient(#b64239,#85271f); color:#fff; border:1px solid #541811;
    }
  `]
})
export class GuestExitComponent {
  readonly confirmed = output<void>();
}
