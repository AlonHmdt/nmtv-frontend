import { Component, inject, input, resource } from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';
import { isValidYouTubeVideoId } from '../utils/share-link.utils';

@Component({
  selector: 'app-handset-lyrics',
  template: `
    @if (song.value(); as match) {
      <iframe [src]="match.frame" [title]="title() + ' — lyrics on Genius'"
        sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox" referrerpolicy="no-referrer"></iframe>
      <a [href]="match.url" target="_blank" rel="noopener noreferrer">Open on Genius ↗</a>
    } @else if (song.isLoading()) {
      <div role="status">Loading lyrics…</div>
    } @else {
      <div class="retro-inset-panel">
        <span>{{title() || 'No song playing'}}</span>
        @if (title()) {
          <span>Lyrics unavailable for this track.</span>
          <a [href]="fallback()" target="_blank" rel="noopener noreferrer">Search Genius ↗</a>
        }
      </div>
    }
  `,
  styles: [`
    :host {display:block;font-size:12px;overflow-wrap:anywhere}
    iframe {display:block;width:100%;height:clamp(240px,65dvh,680px);border:0;background:#191919}
    a {display:inline-block;padding:12px 2px;color:#eedb8a}
    div {padding:12px}
    span {display:block;line-height:1.6}
  `]
})
export class HandsetLyrics {
  readonly videoId = input<string>();
  readonly title = input('');
  readonly fallback = input.required<string>();
  private readonly sanitizer = inject(DomSanitizer);
  readonly song = resource({
    params: () => {
      const id = this.videoId();
      return isValidYouTubeVideoId(id) ? id : undefined;
    },
    loader: async ({params, abortSignal}) => {
      try {
        const response = await fetch('/api/party/lyrics/' + params, {signal: abortSignal});
        if (!response.ok) return null;
        const {genius} = await response.json();
        if (!Number.isSafeInteger(genius?.id) || genius.id < 1 ||
            !/^https:\/\/genius\.com\/[^/?#]+-lyrics$/.test(genius.url)) return null;
        return {
          url: genius.url,
          frame: this.sanitizer.bypassSecurityTrustResourceUrl('/embeds/genius.html#' + genius.id)
        };
      } catch { return null; }
    },
  });
}
