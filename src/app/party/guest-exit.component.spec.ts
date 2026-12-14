import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { GuestExitComponent } from './guest-exit.component';

describe('Guest exit', () => {
  it('only signals a departure after confirmation', () => {
    TestBed.configureTestingModule({providers: [provideZonelessChangeDetection()]});
    const fixture = TestBed.createComponent(GuestExitComponent);
    const confirmed = jasmine.createSpy('confirmed');
    fixture.componentInstance.confirmed.subscribe(confirmed);
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    const leave = root.querySelector<HTMLButtonElement>('.leave')!;
    const dialog = root.querySelector('dialog')!;
    const close = dialog.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!;
    const [stay, confirm] = Array.from(dialog.querySelectorAll<HTMLButtonElement>(':scope > div > button'));
    leave.click();
    expect(dialog.open).toBeTrue();
    stay.click();
    expect(dialog.open).toBeFalse();
    expect(confirmed).not.toHaveBeenCalled();
    leave.click();
    close.click();
    expect(dialog.open).toBeFalse();
    expect(confirmed).not.toHaveBeenCalled();
    leave.click();
    confirm.click();
    expect(confirmed).toHaveBeenCalledTimes(1);
    expect(dialog.open).toBeFalse();
  });
});
