import { afterNextRender, ChangeDetectionStrategy, Component, ElementRef, HostListener, inject, Injector, OnDestroy, signal, viewChild } from '@angular/core';
import { ModalStateService } from '../../services/modal-state.service';
import { isBackKey } from '../../utils/tv-platform.utils';

interface TvQrDetails {
  title: string;
  instruction: string;
  url: string;
  qr?: string;
}

@Component({
  selector: 'app-tv-qr-modal',
  templateUrl: './tv-qr-modal.component.html',
  styleUrl: './tv-qr-modal.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class TvQrModalComponent implements OnDestroy {
  private readonly modalState = inject(ModalStateService);
  private readonly injector = inject(Injector);
  private readonly closeButton = viewChild<ElementRef<HTMLButtonElement>>('closeButton');
  private returnFocus?: HTMLElement;

  readonly details = signal<TvQrDetails | null>(null);

  open(details: TvQrDetails): void {
    if (document.activeElement instanceof HTMLElement) this.returnFocus = document.activeElement;
    this.details.set(details);
    this.modalState.openModal();
    afterNextRender(() => this.closeButton()?.nativeElement.focus(), { injector: this.injector });
  }

  close(): void {
    if (!this.details()) return;
    this.details.set(null);
    this.modalState.closeModal();
    this.returnFocus?.focus();
    this.returnFocus = undefined;
  }

  @HostListener('window:keydown', ['$event'])
  onKey(event: KeyboardEvent): void {
    if (event.defaultPrevented || !this.details()) return;

    if (isBackKey(event) || (event.key === 'Enter' && event.target === document)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      this.close();
    } else if (event.key === 'Tab') {
      event.preventDefault();
      this.closeButton()?.nativeElement.focus();
    }
  }

  ngOnDestroy(): void {
    if (this.details()) this.modalState.closeModal();
  }
}
