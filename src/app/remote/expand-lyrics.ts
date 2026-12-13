import { Directive, ElementRef, inject, OnDestroy, signal } from '@angular/core';

@Directive({
  selector: 'details[appExpandLyrics]', exportAs: 'expandLyrics',
  standalone: true,
  host: { '(toggle)': 'toggle()', '(window:message)': 'onMessage($event)' },
})
export class ExpandLyrics implements OnDestroy {
  private readonly details = inject<ElementRef<HTMLDetailsElement>>(ElementRef).nativeElement;
  private panel?: HTMLElement;
  private observer?: ResizeObserver;

  readonly open = signal(false);

  toggle() {
    this.open.set(this.details.open);
    this.reset();
    if (!this.details.open) return;
    const panel = this.details.closest<HTMLElement>('.guest-remote, main');
    const summary = this.details.querySelector('summary');
    if (!panel || !summary) return;
    this.panel = panel;

    // Keep the same space for the keys, including when the deferred embed arrives.
    let revealed = false;
    const measure = () => {
      if (!this.details.open) return;
      const extra = this.details.offsetHeight - summary.offsetHeight;
      panel.style.setProperty('--lyrics-extra', Math.max(0, extra) + 'px');
      if (!revealed && this.details.querySelector('a')) {
        revealed = true;
        this.details.scrollIntoView({
          block: 'nearest',
          behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
        });
      }
    };
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      this.observer = new ResizeObserver(measure);
      this.observer.observe(this.details);
    }
  }

  onMessage(event: MessageEvent) {
    if (event.data?.type !== 'lyrics-unavailable') return;
    const frame = this.details.querySelector('iframe');
    if (frame && event.source === frame.contentWindow && frame.src.endsWith('#' + event.data.id)) {
      frame.style.height = '104px';
    }
  }

  private reset() {
    this.observer?.disconnect();
    this.panel?.style.removeProperty('--lyrics-extra');
    this.panel = undefined;
  }

  ngOnDestroy() { this.reset(); }
}
