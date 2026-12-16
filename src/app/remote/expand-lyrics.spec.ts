import { Component, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ExpandLyrics } from './expand-lyrics';

@Component({
  imports: [ExpandLyrics],
  template: `
    <main>
      <details appExpandLyrics open>
        <summary>Lyrics</summary>
        <iframe src="about:blank#42" style="height:65dvh"></iframe>
      </details>
    </main>
  `,
})
class LyricsPanel {}

describe('Party lyrics', () => {
  it('keeps the reading height after a late failure signal from the embed', () => {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
    const view = TestBed.createComponent(LyricsPanel);
    view.detectChanges();
    const frame: HTMLIFrameElement = view.nativeElement.querySelector('iframe');
    const height = frame.offsetHeight;
    expect(height).toBeGreaterThan(104);
    window.dispatchEvent(new MessageEvent('message', {
      source: frame.contentWindow,
      data: { type: 'lyrics-unavailable', id: '42' },
    }));
    expect(frame.offsetHeight).toBe(height);
  });
});
