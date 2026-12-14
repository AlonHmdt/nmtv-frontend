import { ChangeDetectionStrategy, Component, DestroyRef, inject, input, signal } from '@angular/core';

@Component({
  selector: 'app-copy-feedback',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {'[class.shown]': 'shown()'},
  template: `
    <span role="status">
      @if (shown()) {
        <svg aria-hidden="true" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8">
          <path d="m3 8 3 3 7-7" />
        </svg>
        Link copied
      }
    </span>
  `,
  styles: [`
    :host {
      display: block;
      width: max-content;
      justify-self: center;
      align-self: center;
      pointer-events: none;
    }
    :host(:not(.shown)) { position: absolute; width: 1px; height: 1px; clip-path: inset(50%); overflow: hidden; }
    :host(.shown) span {
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 5px 9px;
      border: 1px solid #65655e;
      border-radius: 6px;
      background: #242422;
      color: #f4f2ea;
      font: 600 12px/1.35 'Roboto Mono', monospace;
      white-space: nowrap;
    }
  `],
})
export class CopyFeedbackComponent {
  readonly shown = input.required<boolean>();
}

export function createCopyFeedback() {
  const destroyRef = inject(DestroyRef);
  const visible = signal(false);
  let timer: ReturnType<typeof setTimeout> | undefined;

  const reset = () => {
    clearTimeout(timer);
    timer = undefined;
    visible.set(false);
  };

  destroyRef.onDestroy(reset);

  return {
    visible: visible.asReadonly(),
    reset,
    show() {
      if (destroyRef.destroyed) return;
      clearTimeout(timer);
      visible.set(true);
      timer = setTimeout(reset, 2000);
    },
  };
}
