import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PartyIntroComponent } from './party-intro.component';

describe('Party channel selection', () => {
  it('keeps one channel, remembers TV focus and resets on reopening', () => {
    TestBed.configureTestingModule({providers:[provideZonelessChangeDetection()]});
    const fixture = TestBed.createComponent(PartyIntroComponent);
    fixture.detectChanges();
    const intro = fixture.componentInstance;
    intro.showModal();
    const keys = fixture.nativeElement.querySelectorAll('app-party-channels button');
    const start = fixture.nativeElement.querySelector('.nmtv-dialog-action--primary');
    expect(document.activeElement).toBe(start);
    intro.move('ArrowUp');
    intro.move('ArrowRight');
    expect(document.activeElement).toBe(keys[3]);
    intro.move('ArrowDown');
    expect(document.activeElement).toBe(start);
    intro.move('ArrowUp');
    expect(document.activeElement).toBe(keys[3]);
    for (const i of [0,2,3,4,1]) keys[i].click();
    intro.toggle('live');
    expect(intro.selected()).toEqual(['hiphop']);
    intro.close();
    intro.showModal();
    expect(intro.selected().length).toBe(5);
    intro.close();
  });
});
