import { ChangeDetectionStrategy, Component, ElementRef, output, viewChild } from '@angular/core';

@Component({
  selector: 'app-party-intro',
  standalone: true,
  templateUrl: './party-intro.component.html',
  styleUrl: './party-intro.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class PartyIntroComponent {
  readonly dismissed = output<void>();
  close() { this.dialog().nativeElement.close(); }
  readonly enter = output<void>();
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  showModal(): void {
    this.dialog().nativeElement.showModal();
  }
}
