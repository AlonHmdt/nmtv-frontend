import { ChangeDetectionStrategy, Component, ElementRef, output, signal, viewChild } from '@angular/core';

import { PartyChannels, partyIds } from './party-channels';

@Component({
  selector: 'app-party-intro',
  standalone: true,
  imports: [PartyChannels],
  templateUrl: './party-intro.component.html',
  styleUrl: './party-intro.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class PartyIntroComponent {
  readonly dismissed = output<void>();
  close() { this.dialog().nativeElement.close(); }
  readonly enter = output<void>();
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  readonly selected = signal<string[]>(partyIds);
  readonly changed = output<string[]>();
  private lastChannel = 2;

  toggle(id: string) {
    const current = this.selected();
    if (!this.dialog().nativeElement.open || !partyIds.some(channel => channel === id) ||
        (current.length === 1 && current.includes(id))) return;
    const next = current.includes(id) ? current.filter(item => item !== id) : [...current, id];
    this.selected.set(next);
    this.changed.emit(next);
  }

  move(key: string) {
    const dialog = this.dialog().nativeElement;
    const channels = Array.from(dialog.querySelectorAll<HTMLButtonElement>('app-party-channels button'));
    const actions = Array.from(dialog.querySelectorAll<HTMLButtonElement>('.party-intro-actions button'));
    const focused = document.activeElement as HTMLButtonElement;
    const i = channels.indexOf(focused);
    if (i >= 0) this.lastChannel = i;
    if (key === 'ArrowUp') channels[this.lastChannel].focus();
    else if (key === 'ArrowDown') {
      if (i >= 0) actions[i < 2 ? 0 : 1].focus();
      else if (!actions.includes(focused)) actions[1].focus();
    } else if (i >= 0) {
      this.lastChannel = Math.max(0, Math.min(channels.length - 1, i + (key === 'ArrowLeft' ? -1 : 1)));
      channels[this.lastChannel].focus();
    } else actions[key === 'ArrowLeft' ? 0 : 1].focus();
  }

  showModal(): void {
    this.selected.set(partyIds);
    this.lastChannel = 2;
    this.dialog().nativeElement.showModal();
  }
}
