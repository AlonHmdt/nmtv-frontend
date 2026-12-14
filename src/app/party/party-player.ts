import { PlaybackWatch } from '../utils/playback-watch';

interface Player {
  destroy(): void;
  getCurrentTime(): number;
  getDuration(): number;
  getVideoData(): { video_id?: string };
  getPlayerState(): number;
  getVolume(): number;
  setVolume(value:number):void;
  isMuted():boolean;
  mute():void;
  unMute():void;
  playVideo(): void;
  loadVideoById(id: string, startSeconds?: number): void;
}
interface Event {
  target: Player;
  data: number;
}
interface Youtube {
  Player: new (
    element: HTMLElement,
    options: {
      host: string;
      videoId: string;
      playerVars: Record<string, string | number>;
      events: { onReady: (e: Event) => void; onStateChange: (e: Event) => void; onError: (e: Event) => void; onAutoplayBlocked: (e: { target: Player }) => void };
    },
  ) => Player;
}
let loading: Promise<Youtube> | undefined;
function loadApi(): Promise<Youtube> {
  const win = window as Window & { YT?: Youtube };
  if (win.YT?.Player) return Promise.resolve(win.YT);
  if (!loading)
    loading = new Promise<Youtube>((resolve, reject) => {
      const url = 'https://www.youtube.com/iframe_api';
      const existing = document.querySelector<HTMLScriptElement>('script[src="' + url + '"]');
      const script = existing || document.createElement('script');
      const start = Date.now();
      const timer = window.setInterval(() => {
        if (win.YT?.Player) {
          clearInterval(timer);
          resolve(win.YT);
        } else if (Date.now() - start > 12000) {
          clearInterval(timer);
          loading = undefined;
          script.remove();
          reject(Error('YouTube could not connect. Try playback again.'));
        }
      }, 100);
      if (!existing) {
        script.src = url;
        document.head.append(script);
      }
    });
  return loading;
}
export class PartyPlayer {
  private player?: Player;
  private readonly watch = new PlaybackWatch();
  private started = false;
  private offline = false;
  private key = 0;
  private play = 0;
  private id = '';
  private ready = false;
  private retries = 0;
  private requestedVolume?: number;
  private requestedMute?: boolean;
  constructor(private report: (action: string, play: number, remaining?: number) => void) {}
  async load(container: HTMLElement, id: string, play: number, start = 0) {
    const key = ++this.key;
    this.play = play;
    this.started = false;
    this.watch.reset();
    this.id = id;
    this.retries = 0;
    if (this.player && this.ready) {
      this.player.loadVideoById(id);
      this.report('checking', this.play);
      return;
    }
    const yt = await loadApi();
    if (key !== this.key) return;
    this.player?.destroy();
    const slot = document.createElement('div');
    container.textContent = '';
    container.appendChild(slot);
    this.player = new yt.Player(slot, {
      host: 'https://www.youtube-nocookie.com',
      videoId: id,
      playerVars: { start: Math.floor(start), autoplay: 1, controls: 0, disablekb: 1, playsinline: 1, rel: 0, origin: location.origin },
      events: {
        onReady: ({ target }) => {
          if (target === this.player) {
            this.ready = true;
            // The phone can set the volume or mute while still in the lobby.
            if (this.requestedVolume !== undefined) target.setVolume(this.requestedVolume);
            if (this.requestedMute !== undefined) this.setMuted(this.requestedMute);
            target.playVideo();
            this.report('checking', this.play);
          }
        },
        onStateChange: ({ data, target }) => {
          if (target !== this.player || target.getVideoData()?.video_id !== this.id) return;
          if (data === 1) {
            this.started = true;
            this.report('playing', this.play, this.remaining());
          }
          else if (data === 2 || data === 3) this.report('pause', this.play);
          else if (data === 0) this.report('ended', this.play);
        },
        onAutoplayBlocked: ({ target }) => {
          if (target !== this.player) return;
          const id = target.getVideoData()?.video_id;
          if (!id || id === this.id) this.report('autoplayBlocked', this.play);
        },
        onError: ({ data, target }) => {
          if (target !== this.player) return;
          if (navigator.onLine === false) {
            this.connectionLost();
            return;
          }
          const reportedId = target.getVideoData()?.video_id;
          if (reportedId && reportedId !== this.id) return;
          if (![100, 101, 150].includes(data) && this.retries++ === 0) target.loadVideoById(this.id);
          else this.report('error', this.play);
        },
      },
    });
  }
  connectionLost(): void {
    this.offline = true;
    this.watch.reset();
  }

  // Run only after a successful host poll. Room state, not a local queue, owns advancement.
  checkProgress(play: number, suspended: boolean): void {
    const player = this.player;
    if (!this.ready || !player || this.play !== play || suspended || document.hidden ||
        player.getVideoData()?.video_id !== this.id) {
      this.watch.reset();
      return;
    }
    const state = player.getPlayerState();
    if (this.offline) {
      this.offline = false;
      if (state === 0) this.report('ended', play);
      else if (state !== 1) player.playVideo();
      return;
    }
    if (!this.started || (state !== 1 && state !== 3)) {
      this.watch.reset();
      return;
    }

    const position = player.getCurrentTime();
    switch (this.watch.sample(position)) {
      case 'resume': player.playVideo(); break;
      case 'reload': player.loadVideoById(this.id, position); break;
      case 'skip': this.report('skip', play); break;
    }
  }

  position() {
    return this.player?.getVideoData?.()?.video_id === this.id ? this.player.getCurrentTime() : 0;
  }
  remaining() {
    return this.ready && this.player?.getVideoData?.()?.video_id === this.id
      ? Math.max(0, this.player.getDuration() - this.player.getCurrentTime()) : 0;
  }
  setVolume(level: number) {
    this.requestedVolume = level;
    if (this.ready) this.player?.setVolume(level);
  }
  setMuted(mute: boolean) {
    this.requestedMute = mute;
    if (!this.ready || !this.player) return;
    if (mute) this.player.mute();
    else this.player.unMute();
  }
  playbackState() {
    if (!this.ready || !this.player || this.player.getVideoData()?.video_id !== this.id) return;
    const state = this.player.getPlayerState();
    return {
      playing: state === 1,
      stalled: state === -1 || state === 2 || state === 5,
      muted: this.player.isMuted(),
      volume: this.player.getVolume(),
    };
  }
  resume() {
    if (!this.ready || !this.player) return false;
    this.player.playVideo();
    return true;
  }
  dispose() {
    this.key++;
    this.offline = false;
    this.watch.reset();
    this.player?.destroy();
    this.player = undefined;
    this.ready = false;
    this.requestedMute = undefined;
    this.requestedVolume = undefined;
  }
}
