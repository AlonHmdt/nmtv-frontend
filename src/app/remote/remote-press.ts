import { Directive } from '@angular/core';

// Keep a short release visible even on taps too quick for :active to paint.
@Directive({
  selector: '[appRemotePress]',
  host: { '(click)': 'release($event)' },
})
export class RemotePress {
  release(event: MouseEvent) {
    const key = event.target instanceof Element
      ? event.target.closest<HTMLElement>('button:enabled, summary, nav a') : null;
    if (!key) return;
    const kind = key.dataset['haptic'];
    const duration = key.hasAttribute('data-rock') ? 10
      : kind === 'vote' ? 25 : kind === 'power' ? 35 : 15;
    try {
      navigator.vibrate?.(duration);
    } catch {
      // Optional feedback must never interrupt the press animation.
    }
    if (!key.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const end = key.dataset['rock'];
    if (end === 'up' || end === 'down') {
      const tilt = {transform: `var(--${end}-tilt)`, boxShadow: `var(--${end}-shadow)`};
      key.parentElement?.animate([tilt, {...tilt, offset: .25}, {}], {duration: 155, easing: 'ease-out'});
      return;
    }
    const pressed = {
      transform: 'translateY(3px)', filter: 'brightness(.8)',
      boxShadow: 'inset 0 3px 6px #0009, 0 1px #111'
    };
    key.animate([pressed, {...pressed, offset: .28}, {}], {duration: 145, easing: 'ease-out'});
  }
}
