import { Component, DestroyRef, ElementRef, afterNextRender, inject, viewChild } from '@angular/core';

@Component({
  selector: 'app-rotate-phone',
  template: `
    <dialog #prompt class="vintage-texture-bg" aria-labelledby="rotate-title" (cancel)="$event.preventDefault()">
      <section>
        <div class="display nmtv-olive-display">
          <svg viewBox="0 0 108 108" fill="none" stroke="currentColor" stroke-width="5"
            stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M6 46Q10 16 39 10m-12-6 12 6-8 10M102 62Q98 92 69 98m12 6-12-6 8-10"/>
            <g>
              <rect x="36" y="22" width="36" height="64" rx="7"/>
              <path d="M49 29h10M48 79h12" stroke-width="3"/>
            </g>
          </svg>
          <h1 id="rotate-title">Rotate your phone <span>to use the remote</span></h1>
        </div>
        <div class="trim">
          <img src="/images/nmtv-logo-200.png" alt="NMTV">
          <span aria-hidden="true"></span>
        </div>
      </section>
    </dialog>
  `,
  styleUrl: './rotate-phone.scss'
})
export class RotatePhone {
  private readonly prompt = viewChild.required<ElementRef<HTMLDialogElement>>('prompt');
  private readonly destroyRef = inject(DestroyRef);

  constructor() {
    afterNextRender(() => {
      // Browsers without portrait lock (or requiring fullscreen) use the dialog below.
      if (!location.pathname.startsWith('/preview') && navigator.maxTouchPoints) {
        const orientation = screen.orientation as ScreenOrientation & { lock?(mode: 'portrait'): Promise<void> };
        orientation?.lock?.('portrait').then(() => {
          if (this.destroyRef.destroyed) orientation.unlock();
          else this.destroyRef.onDestroy(() => orientation.unlock());
        }).catch(() => {});
      }
      const dialog = this.prompt().nativeElement;
      const landscape = matchMedia('(orientation: landscape) and (max-height: 540px)');
      // Keep the remote, including any open dialogs, mounted behind this top-layer prompt.
      const sync = () => {
        if (landscape.matches) dialog.showModal();
        else dialog.close();
      };
      landscape.addEventListener('change', sync);
      sync();
      this.destroyRef.onDestroy(() => landscape.removeEventListener('change', sync));
    });
  }
}
