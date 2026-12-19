import { Component, effect, input, signal } from '@angular/core';

@Component({
  selector: 'app-ballot-panel',
  host: {class: 'retro-inset-panel'},
  template: `
    <div class="ballot-head">
      <strong>{{closed() && !waiting() ? 'Voting closed' : 'Pick the next clip'}}</strong>
      @if (!waiting() && !closed()) {
        <span aria-live="polite">{{paused() ? 'Paused' : count() ? count() + (count() === 1 ? ' vote in' : ' votes in') : 'Voting open'}}</span>
      }
    </div>
    <div class="slot">
      <div class="keys" [attr.inert]="waiting() ? '' : null" [class.hidden]="visible()">
        <ng-content />
      </div>
      @if (visible()) {
        <div class="lcd" role="status">
          <div class="segments" aria-hidden="true">
            @for (segment of segments; track segment) {
              <i [style.animation-delay.ms]="segment * 85 - 1300"></i>
            }
          </div>
          {{waiting() === 'sync' ? 'Syncing votes…' : 'Tuning in…'}}
        </div>
      }
    </div>
  `,
  styleUrl: './ballot-panel.scss',
})
export class BallotPanel {
  readonly count = input(0);
  readonly paused = input(false);
  readonly closed = input(false);
  readonly waiting = input<'sync' | 'song' | null>(null);
  readonly segments = Array.from({length: 16}, (_, i) => i);
  readonly visible = signal(false);

  constructor() {
    effect(cleanup => {
      if (!this.waiting()) {
        this.visible.set(false);
        return;
      }
      const timer = window.setTimeout(() => this.visible.set(true), 300);
      cleanup(() => clearTimeout(timer));
    });
  }
}
