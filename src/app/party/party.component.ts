import { PlaybackCheck, PlaybackSample } from '../remote/playback-check';
import { BallotPanel } from './ballot-panel';
import { RemotePress } from '../remote/remote-press';
import { guestBallot, partyDisplay } from './party-handset';
import { AboutModalComponent } from '../components/about-modal/about-modal.component';
import { InstallModalComponent } from '../components/install-modal/install-modal.component';
import { GuestExitComponent } from './guest-exit.component';
import { PlaybackOverlayComponent } from '../components/playback-overlay/playback-overlay.component';
import { PlaybackNoticeComponent } from '../components/video-player/playback-notice.component';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { PlaybackRemoteService } from '../remote/playback-remote.service';
import { RemoteAction } from '../remote/protocol';
import { RemoteService } from '../remote/remote.service';
import { RotatePhone } from '../remote/rotate-phone';
import { environment } from '../../environments/environment';
import { toShareableChannel } from '../utils/share-link.utils';
import { UmamiHeartbeat } from '../utils/umami-heartbeat';
import {
  Component,
  afterRenderEffect,
  computed,
  effect,
  viewChild,
  ElementRef,
  HostListener,
  inject,
  OnDestroy,
  OnInit,
  signal,
  untracked,
  ViewChild,
} from '@angular/core';
import { ShareCornerComponent } from '../components/share-corner/share-corner.component';
import { CopyFeedbackComponent, createCopyFeedback } from '../components/copy-feedback/copy-feedback.component';
import { PartyInviteDetailsComponent } from '../components/party-invite/party-invite-details.component';
import { SupportCornerComponent } from '../components/support-corner/support-corner.component';
import { ChannelSelectorComponent } from '../components/channel-selector/channel-selector.component';
import { OldTVEffect } from '../components/video-player/tv-static-effect';
import { VideoPlayerControlService } from '../services/video-player-control.service';
import { HelpersService } from '../services/helpers.service';
import { ActivatedRoute, Router } from '@angular/router';
import { isBackKey } from '../utils/tv-platform.utils';
import { ModalStateService } from '../services/modal-state.service';
import { PwaService } from '../services/pwa.service';
import { QueueService } from '../services/queue.service';
import { PartyError, request, RoomState, Session, Welcome } from './party-api';
import { PartyPlayer } from './party-player';
import { DomSanitizer } from '@angular/platform-browser';

const ROOM_TIMEOUT = 'Room updates timed out. Reconnecting…';
type ExitAction = Extract<RemoteAction, 'partyEnd' | 'powerOff' | 'watch'>;

@Component({
  standalone: true, imports:[BallotPanel, RemotePress, GuestExitComponent, AboutModalComponent, InstallModalComponent, PlaybackOverlayComponent, PlaybackNoticeComponent, RotatePhone, ChannelSelectorComponent, ShareCornerComponent, SupportCornerComponent, CopyFeedbackComponent, PartyInviteDetailsComponent],
  selector: 'app-party',
  templateUrl: './party.component.html',
  styleUrls: ['../../styles/_broadcast-brand.scss', './party.component.scss', './party-banners.scss'],
})
export class PartyComponent implements OnInit, OnDestroy {
  drawLabel(counts: number[]): string {
    return counts[0] === 0 ? '🎲 No votes · Party pick' : `🎲 Tie-break · ${counts[0]}–${counts[1]}`;
  }

  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private modalState = inject(ModalStateService);
  readonly host = this.route.snapshot.data['host'] === true;
  private readonly heartbeat = new UmamiHeartbeat(this.host ? 'Party Host Heartbeat' : 'Party Guest Heartbeat');
  readonly phone = inject(RemoteService);
  private readonly playback = inject(PlaybackRemoteService);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly geniusId = computed(() => this.state()?.songInfo?.genius?.id);
  readonly lyricsFrame = computed(() => {
    const id = this.geniusId();
    return id && Number.isSafeInteger(id) && id > 0
      ? this.sanitizer.bypassSecurityTrustResourceUrl('/embeds/genius.html#' + id)
      : null;
  });
  @ViewChild('songDialog') songDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('screen', { static: true }) screen!: ElementRef<HTMLElement>;
  state = signal<RoomState | null>(null);
  readonly voteLabel = computed(() => {
    const room = this.state();
    if (!room || room.now.bumper) return '';
    if (room.phase === 'locked' && room.result) {
      return room.result.counts.some(count => count > 0) ? 'VOTES ARE IN!' : 'PARTY PICK!';
    }
    if (room.phase !== 'open' && room.phase !== 'paused') return '';
    const count = room.voteCount ?? 0;
    if (!count) return 'PICK THE NEXT CLIP!';
    return count === 1 ? '1 VOTE IN' : `${count} VOTES IN`;
  });

  readonly participants = computed(() => {
    const room = this.state();
    if (!room) return 0;
    if (!this.host) return room.participants ?? room.guests;
    return room.guests + Number(this.hostRemoteConnected());
  });

  private hostRemoteConnected() {
    return this.host && this.phone.enabled && this.phone.paired() && this.phone.online();
  }
  notice = signal('');
  private readonly copyFeedback = createCopyFeedback();
  readonly inviteCopied = this.copyFeedback.visible;
  readonly joinBursts = signal<number[]>([]);
  finishJoinBurst(id: number) {
    this.joinBursts.update(bursts => bursts.filter(burst => burst !== id));
  }
  busy = signal(false);
  invite = signal<{ url: string; qr: string } | null>(null);
  panel = signal<'invite' | 'exit' | 'refresh' | null>(null);
  readonly afterBallot = signal(false);
  caption = signal<'now'|'choices'|'next'|null>(null);
  private countdownTimer?: number;
  private noticeTimer?: number;
  private pollErrorMessage?: string;
  private phoneFeedbackTimer?: number;
  private lockTimer?:number;
  readonly clipShare = computed(() => {
    const clip = this.state()?.now;
    if (!clip?.id || clip.bumper) return null;
    return {channel: toShareableChannel(clip.source), video: {...clip, id: clip.id}, origin: 'https://nmtv.online'};
  });
  readonly captionMask = signal(true);
  readonly muted = signal(false);
  readonly captionsEnabled = signal(false);
  readonly volumeLevel = signal(100);
  readonly showVolume = signal(false);
  private maskTimer?: number;
  private volumeTimer?: number;
  readonly connectionInterrupted = signal(false);
  readonly guestView = computed(() => {
    const room = this.state();
    return room ? guestBallot(room) : null;
  });
  readonly songView = signal<'lyrics' | 'credits' | null>(null);
  private readonly playbackCheck = new PlaybackCheck(
    this.playback, () => this.readPlayback(), () => this.player.resume(),
    () => {
      this.playbackRecovery.set(true);
      if (this.hostRemoteConnected()) this.playback.requestNotice('play');
    },
  );
  protected userMuted = false;
  readonly pwa = inject(PwaService);
  async refreshDecision(end:boolean) {
    if (!this.session || this.busy()) return;
    if(end) {
      this.busy.set(true);
      try { await request(this.session.code,'DELETE',undefined,this.session.token); }
      catch(error) {
        if (!(error instanceof PartyError && error.status===410)) { this.failed(error); return; }
      } finally {this.busy.set(false);}
      this.reset();
      this.track('Room Ended');
      await this.router.navigateByUrl('/',{replaceUrl:true});
    } else {
      this.closePanel();
      await this.poll();
    }
  }
  leaveAsGuest() {
    if (this.host || !this.session) return;
    // Forget auto-join, but retain the voter identity so rejoining cannot cast a second vote.
    try {
      const last = JSON.parse(localStorage.getItem('party.lastGuest') || 'null');
      if (last?.code === this.session.code) localStorage.removeItem('party.lastGuest');
    } catch { /* Storage may be unavailable. Navigation still disconnects this view. */ }
    // ngOnDestroy sends the guest-only leave request and stops polling.
    void this.router.navigateByUrl('/', { replaceUrl: true });
  }

  @HostListener('window:pagehide')
  guestLeft() {
    const session=this.session;
    if(!this.host && session) void request(session.code+'/leave','POST',{},session.token,true).catch(()=>{});
  }
  seconds = signal<number | null>(null);
  code = location.hash.slice(1).toUpperCase();
  remote = inject(VideoPlayerControlService);
  private helpers = inject(HelpersService);
  readonly isAndroidTv = this.helpers.isAndroidTV();
  private readonly oldTVEnabled = inject(QueueService).oldTVEnabled;
  private readonly vcrCanvas = viewChild<ElementRef<HTMLCanvasElement>>('vcrCanvas');
  readonly vcrActive = computed(() => {
    const room = this.state();
    return this.host && !!room && room.phase !== 'lobby' && this.oldTVEnabled();
  });
  readonly playbackRecovery = signal(false);
  tuned = signal(false);
  tuning = signal(false);
  private snow?:OldTVEffect;
  powerExit = false;
  private swipeStart?: Touch;
  touchStart(event:TouchEvent) { this.swipeStart=event.touches[0]; }
  touchEnd(event:TouchEvent) {
    const start=this.swipeStart, end=event.changedTouches[0];
    this.swipeStart=undefined;
    if (!start || !end) return;
    const dy=end.clientY-start.clientY;
    if(Math.abs(dy)>65 && Math.abs(dy)>1.5*Math.abs(end.clientX-start.clientX))
      this.leave(dy<0 ? '/2000s':'/rock');
  }
  @ViewChild('snow',{static:true}) canvas!:ElementRef<HTMLCanvasElement>;
  private session?: Session;
  private pendingExit?: ExitAction;
  private startWhenReady = false;
  async tune() {
    if (this.busy() || this.tuning()) return;
    this.tuning.set(true);
    this.snow = new OldTVEffect(this.canvas.nativeElement, 'channelSwitch', { tvMode: this.helpers.isTV() });
    this.snow.start();
    this.helpers.playStaticSound();
    try {
      await Promise.all([this.enter(), new Promise(r => setTimeout(r, 800))]);
    } finally {
      this.stopTuning();
    }
  }

  private stopTuning() {
    if (!this.snow) return;
    this.snow.destroy();
    this.snow = undefined;
    this.helpers.stopStaticSound();
    this.tuning.set(false);
  }
  private toggleCaptions() {
    if (!this.host) return;
    this.captionsEnabled.update(enabled => !enabled);
    this.player.setCaptions(this.captionsEnabled());
  }
  control(action:string) {
    if (action === 'partyCaptions') this.toggleCaptions();
    if(action==='Invite friends') void this.showInvite();
    if(action==='Shuffle options') this.sendEvent('shake');
    if (action === 'Retry playback') this.resume();
    if(action==='power' || action==='Exit PARTY MODE') {
      this.powerExit=action==='power'; this.leave();
    }
  }
  private active = true;
  private timer?: number;
  private fetching = false;
  private refreshOnReturn = false;
  readonly syncingVotes = signal(false);
  private loadingInviteFor?: Session;
  private mediaPlay = 0;
  private mediaId = '';
  private mediaStarted = false;
  private events: Promise<void> = Promise.resolve();
  private exitDecision?: (ok: boolean) => void;
  private returnFocus?: HTMLElement;
  private player = new PartyPlayer((action, play, remaining) => {
    if (!this.active || play !== this.mediaPlay) return;
    if (action === 'checking' || action === 'autoplayBlocked') {
      this.playbackCheck.schedule();
      return;
    }
    if (action === 'pause') this.playbackCheck.schedule();
    // Only the iframe can confirm playback. Polling also sends "playing" to repair deadlines.
    if (action === 'playing') {
      this.mediaStarted = true;
      this.playbackRecovery.set(false);
      this.playbackCheck.playing();
    }
    this.sendEvent(action, play, remaining);
    // Reports are serialized. The player can try both queued IDs before the
    // first error is acknowledged, without advancing the room or its votes.
    if (action === 'error' && !this.mediaStarted) {
      const room = this.state();
      const backup = room?.backupIds?.[play - room.play];
      if (room?.phase === 'loading' && backup) this.loadClip(backup, play + 1);
    }
  });

  private readonly banner = viewChild<ElementRef<HTMLElement>>('banner');
  private readonly joinBadge = viewChild<ElementRef<HTMLElement>>('joinBadge');
  private readonly ballotRound = computed(() => this.state()?.round);

  private layoutBanner(banner: HTMLElement, badge?: HTMLElement) {
    banner.style.removeProperty('bottom');
    const layout = getComputedStyle(banner);
    // Compact layouts reserve QR space in CSS. Use collision clearance for the TV layout.
    if (badge && layout.getPropertyValue('--compact-broadcast-banner').trim() !== '1') {
      const gap = 10;
      const qr = badge.getBoundingClientRect();
      const right = banner.getBoundingClientRect().right;
      const baseline = parseFloat(layout.bottom);
      const clearance = document.documentElement.clientHeight - qr.top + gap;
      if (right + gap > qr.left && baseline < clearance) {
        banner.style.bottom = Math.ceil(clearance) + 'px';
      }
    }

    banner.style.removeProperty('--ballot-font');
    if (!banner.classList.contains('tv-ballot') || !matchMedia('(orientation: landscape)').matches) return;
    const titles = Array.from(banner.querySelectorAll<HTMLElement>('.ballot-option span'));
    if (!titles.length) return;
    // Keep the two options at the same size. Reserve ellipsis for exceptionally long titles.
    const size = parseFloat(getComputedStyle(titles[0]).fontSize);
    const ratio = Math.min(...titles.map(title => title.clientWidth / title.scrollWidth));
    if (ratio < 1) {
      const adjustedSize = Math.max(10, Math.floor(size * ratio * 2) / 2);
      banner.style.setProperty('--ballot-font', adjustedSize + 'px');
    }
  }

  constructor() {
    if (this.host) {
      afterRenderEffect(onCleanup => {
        const banner = this.banner()?.nativeElement;
        if (!banner) return;
        const badge = this.joinBadge()?.nativeElement;
        this.ballotRound(); // Shuffle can replace both titles without replacing the banner.
        const layout = () => this.layoutBanner(banner, badge);
        layout();
        window.addEventListener('resize', layout);
        const observer = new ResizeObserver(layout);
        if (badge) observer.observe(badge);
        onCleanup(() => {
          window.removeEventListener('resize', layout);
          observer.disconnect();
        });
      });
    }
    if (this.host && this.phone.enabled) {
      this.phone.commands.pipe(takeUntilDestroyed()).subscribe(({action, value}) => this.handleCommand(action, value));
      effect(() => {
        const room = this.state();
        const clip = room?.now;
        const options = (room?.options ?? []).slice(0, 2).map(title => title.slice(0, 160));
        const participants = this.participants();
        const muted = this.muted();
        const partyCaptions = this.captionsEnabled();
        const volume = this.volumeLevel();
        const invite = this.invite()?.url ?? '';
        const lyrics = room?.songInfo?.genius?.url ?? '';
        const display = partyDisplay(room, this.connectionInterrupted() ? 'offline' : this.panel() === 'refresh' ? 'refresh' : '');
        untracked(() => this.phone.update({
          ...display,
          off: false,
          mode: !room || room.phase === 'lobby' ? 'lobby' : 'party',
          partyEnabled: environment.partyMode,
          device: this.isAndroidTv ? 'apk' : this.helpers.isTvBrowser() ? 'tv' : 'desktop',
          participants,
          voteCount: room?.voteCount ?? 0,
          tuning: room?.phase === 'loading',
          roomCode: room?.code ?? '',
          invite,
          title: clip?.bumper ? '' : clip?.title.slice(0, 200) ?? '',
          videoId: clip?.bumper ? '' : clip?.id ?? '',
          lyrics: !clip?.bumper && /^https:\/\/genius\.com\/[^/?#]+-lyrics$/.test(lyrics) ? lyrics : '',
          shuffled: room?.phase !== 'open' || room.shaken,
          ballot: this.hostBallot(room),
          vote: room?.vote ?? null,
          options, muted, volume, partyCaptions,
        }));
      });
    }
    if (this.host) {
      effect(() => {
        const suspended = this.playbackSuspended();
        // Re-sample the iframe on phone replacement or reconnect.
        this.phone.online();
        this.phone.paired();
        untracked(() => {
          this.playbackCheck.reset();
          if (!suspended && this.mediaPlay) this.playbackCheck.schedule();
        });
      });
    }
    effect(onCleanup => {
      if (this.tuning() || !this.vcrActive()) return;
      const canvas = this.vcrCanvas()?.nativeElement;
      if (!canvas) return;
      const vcr = new OldTVEffect(canvas, 'oldTV', { tvMode: this.helpers.isTV() });
      vcr.start();
      onCleanup(() => vcr.destroy());
    });
  }

  private hostBallot(room: RoomState | null): string {
    return room?.hostVoting && room.phase === 'open' && room.options.length === 2
      ? `${room.code}:${room.round}:${room.voteVersion}` : '';
  }

  private handleCommand(action: RemoteAction, value?: string) {
    if (!this.active || !this.phone.paired() || this.phone.state().off) return;
    const room = this.state();
    switch (action) {
      case 'partyVote': {
        const ballot = this.hostBallot(room);
        if (!ballot || !value?.startsWith(ballot + ':')) return;
        const pick = value.slice(ballot.length + 1);
        if (pick === '0' || pick === '1' || pick === 'x') void this.vote(pick === 'x' ? null : Number(pick));
        break;
      }
      case 'partyStart':
        if (!room && this.busy()) this.startWhenReady = true;
        if (room?.phase === 'lobby') {
          if (this.panel() === 'refresh') this.closePanel();
          this.sendEvent('begin');
        }
        break;
      case 'partyCaptions':
        this.toggleCaptions();
        break;
      case 'partyShuffle':
        if (!this.connectionInterrupted() && room?.phase === 'open' && !room.shaken) this.sendEvent('shake',room.play,undefined,true);
        break;
      case 'volumeUp':
      case 'volumeDown':
        this.adjustVolume(action === 'volumeUp' ? 5 : -5);
        if (this.muted()) this.setMuted(false);
        break;
      case 'mute':
        this.setMuted(!this.muted());
        break;
      case 'partyEnd':
      case 'powerOff':
      case 'watch':
        if (this.busy()) this.pendingExit = action;
        else void this.leaveFromPhone(action);
        break;
    }
  }

  private async leaveFromPhone(action: ExitAction) {
    // The handset already confirmed. Close the room before navigating, so the
    // route guard won't prompt again or permit a failed DELETE to strand guests.
    if (this.exitDecision) await this.confirmExit(false);
    if (this.session) await this.confirmExit(true);
    if (this.session || !this.active) return;
    const resume = action === 'partyEnd';
    const left = await this.router.navigateByUrl('/', {state: {partyResume: resume}});
    if (left && !resume) {
      void this.playback.exitFullscreen();
      if (action === 'watch') this.phone.disconnect();
    }
  }

  private joinOnVisibility = false;

  async ngOnInit() {
    if (this.host) {
      const saved = sessionStorage.getItem('party.host');
      if (saved) {
        try {
          this.session = JSON.parse(saved);
        } catch {
          sessionStorage.removeItem('party.host');
        }
      }
    } else if (/^[A-Z2-9]{6}$/.test(this.code)) {
      if (document.hidden) this.joinOnVisibility = true;
      else await this.enter();
    }
    if (this.host && this.session && (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming)?.type==='reload')
      this.openPanel('refresh');
    if (this.host && !this.session && history.state?.partyEnter) await this.tune();
    await this.poll();
    if(this.panel()==='refresh' && this.state()?.phase==='open') this.sendEvent('pause');
    if(this.host && this.session && !this.invite()) await this.showInvite(false);
    if (!this.active) return;
    this.schedulePolling();
  }

  private schedulePolling() {
    clearInterval(this.timer);
    const interval = !this.host && document.hidden ? 15000 : 2000;
    this.timer = window.setInterval(() => void this.poll(), interval);
  }

  @HostListener('document:visibilitychange')
  guestVisibilityChanged() {
    if (!this.active) return;
    this.updateCountdown();
    if (this.host) {
      if (document.hidden) this.playbackCheck.reset();
      else this.playbackCheck.schedule();
      return;
    }
    this.trackLyrics();
    if (this.joinOnVisibility && !document.hidden) {
      this.joinOnVisibility = false;
      void this.enter();
    }
    if (this.timer !== undefined) this.schedulePolling();
    if (document.hidden) {
      const session = this.session;
      // Send the hidden heartbeat even if a foreground poll is still running.
      if (session) void request(session.code + '/state', 'GET', undefined, session.token, true).catch(() => {});
    } else if (this.session) {
      this.syncingVotes.set(true);
      if (this.fetching) this.refreshOnReturn = true;
      else void this.poll();
    }
  }

  private updateCountdown() {
    if (!this.host) return;
    clearTimeout(this.countdownTimer);
    const deadline = this.state()?.deadline;
    if (document.hidden || !deadline) {
      this.seconds.set(null);
      return;
    }
    const remaining = deadline - Date.now();
    const seconds = Math.max(0, Math.ceil(remaining / 1000));
    this.seconds.set(seconds <= 30 ? seconds : null);
    if (remaining > 0) {
      const delay = seconds > 30 ? remaining - 30000 : remaining - (seconds - 1) * 1000;
      this.countdownTimer = window.setTimeout(() => this.updateCountdown(), delay);
    }
  }

  openSong(view: 'lyrics' | 'credits') {
    const dialog = this.songDialog?.nativeElement;
    const info = this.state()?.songInfo;
    if (!dialog || !(view === 'credits' ? info?.credits?.rows.length : info?.genius)) return;
    this.songView.set(view);
    dialog.showModal();
    if (view === 'lyrics') this.trackLyrics(true);
  }

  private lyricsAvailablePlay?: number;
  private lyricsOpenedPlay?: number;

  trackLyrics(opened = false) {
    const room = this.state();
    if (this.host || document.hidden || !room?.songInfo?.genius || !window.umami) return;
    if (this.lyricsAvailablePlay !== room.play) {
      this.lyricsAvailablePlay = room.play;
      this.track('Lyrics Available');
    }
    if (opened && this.lyricsOpenedPlay !== room.play) {
      this.lyricsOpenedPlay = room.play;
      this.track('Lyrics Opened');
    }
  }

  private track(event: string) {
    window.umami?.track('Party ' + event, { role: this.host ? 'host' : 'guest' });
  }

  async enter() {
    if (this.busy()) return;
    this.busy.set(true);
    this.notice.set('');
    try {
      const code = this.code.trim().toUpperCase();
      if (!this.host && navigator.locks) {
        await navigator.locks.request('party.join.' + code, () => this.connectToRoom(code));
      } else {
        await this.connectToRoom(code);
      }
      if (!this.active || !this.session) return;
      if (this.host) await this.showInvite(false);
      if (!this.host) localStorage.setItem('party.lastGuest',JSON.stringify({code:this.session!.code,at:Date.now()}));
      if (!this.host) history.replaceState(history.state, '', '/party#' + this.session!.code);
    } catch (error) {
      this.failed(error);
    } finally {
      this.busy.set(false);
      if (this.host && this.active) {
        const exit = this.pendingExit;
        this.pendingExit = undefined;
        if (exit) await this.leaveFromPhone(exit);
        else if (this.startWhenReady && this.state()?.phase === 'lobby') this.sendEvent('begin');
        this.startWhenReady = false;
      }
    }
  }

  private async connectToRoom(code: string) {
    if (!this.active) return;
    const saved = !this.host && localStorage.getItem('party.member.' + code);
    if (saved) {
      this.session = { code, token: saved };
      const state = await request<RoomState>(code + '/state', 'GET', undefined, saved);
      this.apply(state);
    } else {
      const reply = await request<Welcome>(this.host ? 'rooms' : code + '/join', 'POST',
        {
          ...(this.hostRemoteConnected() ? {hostRemote: true} : {}),
          ...(this.host && history.state?.partyChannels ? {channels: history.state.partyChannels} : {})
        });
      if (!this.host) localStorage.setItem('party.member.' + code, reply.token);
      if (!this.active) {
        if (!this.host) void request(code + '/leave', 'POST', {}, reply.token, true).catch(() => {});
        return;
      }
      this.session = { code: reply.state.code, token: reply.token };
      if (this.host) {
        sessionStorage.setItem('party.host', JSON.stringify(this.session));
        if (reply.voterToken) localStorage.setItem('party.member.' + this.session.code, reply.voterToken);
      }
      this.apply(reply.state);
      this.track(this.host ? 'Room Created' : 'Guest Joined');
    }
  }

  private apply(next: RoomState) {
    if (!this.active || this.session?.code !== next.code || (this.state()?.version || 0) > next.version)
      return;
    const prev = this.state();
    if (next.deadline !== prev?.deadline) {
      clearTimeout(this.lockTimer);
      if (next.deadline) this.lockTimer = window.setTimeout(() => {
        if (this.host || !document.hidden) void this.poll();
      }, Math.max(0, next.deadline - Date.now() + 20));
    }
    if (this.host && next.phase === 'lobby' && prev?.phase === 'lobby' && prev.code === next.code) {
      const joined = next.members - prev.members;
      if (joined > 0 && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        const ids = Array.from({length: joined}, (_, i) => prev.members + i + 1);
        this.joinBursts.update(bursts => [...bursts, ...ids]);
      }
    } else if (this.joinBursts().length) {
      this.joinBursts.set([]);
    }
    if (next.play !== prev?.play || next.now.id !== prev?.now.id ||
        (this.songView() === 'credits' && !next.songInfo?.credits?.rows.length) ||
        (this.songView() === 'lyrics' && !next.songInfo?.genius)) {
      this.songDialog?.nativeElement.close();
    }
    this.state.set(next);
    this.trackLyrics();
    if (next.deadline !== prev?.deadline) this.updateCountdown();
    const time = this.player.position();
    const remaining = this.player.remaining();
    const hasBallot = next.phase === 'open' && next.options.length === 2;
    const titleStart = hasBallot ? 20 : 10;
    const nowTitle = (time >= titleStart && time < titleStart + 10) || (time + remaining > 60 && remaining <= 50 && remaining > 29.5);
    const previousCaption = this.caption();
    this.caption.set(!this.host || next.now.bumper ? null :
      next.phase === 'locked' ? 'next' :
      next.play !== this.mediaPlay ? null :
      hasBallot && time >= 10 && time < 20 ? 'choices' :
      ['open','linear','paused'].includes(next.phase) && nowTitle ? 'now' : null);
    if (previousCaption !== this.caption()) {
      this.afterBallot.set(previousCaption === 'choices' && this.caption() === 'now');
    }
    if (next.phase === 'lobby' && prev?.phase !== 'lobby' && this.host)
      setTimeout(() => document.querySelector<HTMLButtonElement>('.party-begin')?.focus());

    if (next.phase==='open' || next.phase==='locked') this.tuned.set(true);
    // A poll can still describe the failed song while its error is in flight.
    if (this.host && this.panel() !== 'refresh' && next.phase !== 'lobby' && next.now.id &&
        (next.play > this.mediaPlay || (next.play === this.mediaPlay && next.now.id !== this.mediaId))) {
      let seconds = 0;
      try {
        const saved = JSON.parse(sessionStorage.getItem('party.position') || 'null');
        if (saved?.code === next.code && saved.play === next.play) seconds = Number(saved.seconds) || 0;
      } catch {
        /* A missing position starts the clip normally. */
      }
      this.loadClip(next.now.id, next.play, seconds);
    }
  }

  private loadClip(id: string, play: number, seconds = 0) {
    clearTimeout(this.maskTimer);
    this.maskTimer = undefined;
    this.captionMask.set(true);
    this.mediaPlay = play;
    this.mediaId = id;
    this.mediaStarted = false;
    this.playbackCheck.reset();
    this.playbackRecovery.set(false);
    void this.player.load(this.screen.nativeElement, id, play, seconds).catch((error) => {
      if (this.active && play === this.mediaPlay && id === this.mediaId) {
        this.playbackRecovery.set(true);
        this.notice.set(error.message);
      }
    });
  }

  private phoneFeedback(message: string) {
    if (!this.active || !this.hostRemoteConnected()) return;
    clearTimeout(this.phoneFeedbackTimer);
    this.phone.update({feedback: message});
    this.phoneFeedbackTimer = window.setTimeout(() => this.phone.update({feedback: ''}), 3000);
  }

  private failed(error: unknown, fromPoll = false) {
    if (!this.active) return;
    clearTimeout(this.noticeTimer);
    this.pollErrorMessage = undefined;
    if (error instanceof PartyError && [403, 410].includes(error.status)) {
      const returnToPower = this.host && this.panel()==='refresh';
      this.reset();
      if (returnToPower) void this.router.navigateByUrl('/',{replaceUrl:true});
    }
    if (error instanceof Error && error.name === 'TimeoutError') {
      this.notice.set(this.session ? ROOM_TIMEOUT : 'The room took too long to respond. Please try again.');
    } else {
      this.notice.set(error instanceof Error ? error.message : 'Connection interrupted. Trying again.');
    }
    if (!this.host && this.session) {
      const message = this.notice();
      if (fromPoll) this.pollErrorMessage = message;
      else this.noticeTimer = window.setTimeout(() => {
        if (this.notice() === message) this.notice.set('');
      }, 5000);
    }
  }
  private reset() {
    this.syncingVotes.set(false);
    this.songView.set(null);
    this.lyricsAvailablePlay = undefined;
    this.lyricsOpenedPlay = undefined;
    if (!this.host) localStorage.removeItem('party.lastGuest');
    if (this.host) {
      sessionStorage.removeItem('party.host');
      sessionStorage.removeItem('party.position');
    }
    if (this.session) localStorage.removeItem('party.member.' + this.session.code);
    clearTimeout(this.volumeTimer);
    if (this.host) this.playbackCheck.reset();
    if (this.host) this.playback.dismissNotice();
    clearTimeout(this.maskTimer);
    this.userMuted = false;
    this.muted.set(false);
    this.captionsEnabled.set(false);
    this.volumeLevel.set(100);
    this.showVolume.set(false);
    this.session = undefined;
    this.state.set(null);
    this.updateCountdown();
    clearTimeout(this.lockTimer);
    clearTimeout(this.noticeTimer);
    this.playbackRecovery.set(false);
    this.panel.set(null);
    this.invite.set(null);
    this.loadingInviteFor = undefined;
    this.player.dispose();
    this.connectionInterrupted.set(false);
    this.mediaPlay = 0; this.tuned.set(false);
  }
  @HostListener('window:offline')
  onOffline() {
    if (this.session) this.connectionInterrupted.set(true);
    if (this.host && this.session) {
      this.pollErrorMessage = 'Connection interrupted. Trying again.';
      this.notice.set(this.pollErrorMessage);
      this.player.connectionLost();
      this.playbackCheck.reset();
    }
  }

  @HostListener('window:online')
  onOnline() {
    if (this.active && this.session) void this.poll();
  }

  private async poll() {
    const session = this.session;
    if (!session || this.fetching) return;
    this.fetching = true;
    try {
      const state = await request<RoomState>(session.code + '/state', 'GET', undefined, session.token, false, this.hostRemoteConnected());
      if (this.session === session) {
        if (this.notice() === this.pollErrorMessage || (this.host && this.notice() === ROOM_TIMEOUT)) this.notice.set('');
        this.pollErrorMessage = undefined;
        if (this.connectionInterrupted()) {
          this.connectionInterrupted.set(false);
          if (this.host) this.playbackCheck.schedule();
        }
        this.apply(state);
        if (!this.refreshOnReturn) this.syncingVotes.set(false);
        if (this.active && state.code === session.code) this.heartbeat.sample();
        if (this.host && this.state()?.play === state.play) {
          this.player.checkProgress(state.play, this.playbackSuspended() || this.playbackRecovery() ||
            state.phase === 'lobby' || state.phase === 'stalled');
        }
        if (this.host && state.phase === 'open' && !state.deadline && this.player.remaining() > 0)
          this.sendEvent('playing', state.play, this.player.remaining());
        if (this.host && state.play === this.mediaPlay && this.player.position() > 0)
          sessionStorage.setItem(
            'party.position',
            JSON.stringify({ code: state.code, play: state.play, seconds: this.player.position() }),
          );
      }
    } catch (error) {
      if (this.session === session) {
        const interrupted = (navigator.onLine === false ||
          error instanceof TypeError || (error instanceof Error && error.name === 'TimeoutError') ||
          (error instanceof PartyError && error.status >= 500));
        if (interrupted) this.onOffline();
        else this.failed(error, true);
      }
    } finally {
      this.fetching = false;
      if (this.refreshOnReturn) {
        this.refreshOnReturn = false;
        if (this.active && !document.hidden) void this.poll();
      }
    }
  }
  async vote(choice: number | null) {
    const state = this.state(),
      session = this.session;
    if (!state || !session || this.connectionInterrupted() || this.busy() || this.syncingVotes() || (this.host ? !this.hostBallot(state) : state.canVote === false)) return;
    this.busy.set(true);
    this.notice.set('');
    try {
      this.apply(
        await request<RoomState>(
          session.code + (this.host ? '/host-vote' : '/vote'),
          'PUT',
          {
            round: state.round,
            choice,
            previous: state.voteVersion,
          },
          session.token,
        ),
      );
      if(choice!==state.vote) this.track(choice===null?'Vote Removed':state.vote===null?'Vote Cast':'Vote Changed');
    } catch (error) {
      this.failed(error);
      if (this.host) this.phoneFeedback('Could not confirm your vote. Checking the ballot…');
      await this.poll();
    } finally {
      this.busy.set(false);
      if (this.host && this.active && this.pendingExit) {
        const exit = this.pendingExit;
        this.pendingExit = undefined;
        await this.leaveFromPhone(exit);
      }
    }
  }
  sendEvent(action: string, play = this.state()?.play, remaining?: number, fromPhone = false) {
    const session = this.session,
      round = this.state()?.round;
    if (!this.host || !session || !play) return;
    if (action === 'playing' && this.captionMask() && this.maskTimer === undefined && this.mediaPlay === play) {
      this.maskTimer = window.setTimeout(() => this.captionMask.set(false), 5000);
    }
    const reportedId = play === this.mediaPlay ? this.mediaId : undefined;
    this.events = this.events.then(async () => {
      if (!this.active || session !== this.session || play !== this.state()?.play) return;
      if (reportedId && reportedId !== this.state()?.now.id) return;
      try {
        const phase = this.state()?.phase;
        const state = await request<RoomState>(
          session.code + '/event',
          'POST',
          { action, play, round, remaining },
          session.token,
        );
        this.apply(state);
        if(action === 'begin' && phase === 'lobby' && state.phase !== 'lobby') this.track('Music Started');
        if (action === 'shake' && state.round !== round) {
          this.track('Options Shuffled');
          this.closePanel();
          const message = 'Fresh mix. Vote on the new pair.';
          this.notice.set(message);
          clearTimeout(this.noticeTimer);
          this.noticeTimer = window.setTimeout(() => {
            if (this.notice() === message) this.notice.set('');
          }, 4000);
        } else if (action === 'playing') {
          if (this.notice() !== 'Fresh mix. Vote on the new pair.') this.notice.set('');
        }
      } catch (error) {
        if (fromPhone && action === 'shake' && error instanceof PartyError && error.status === 409 && this.hostRemoteConnected()) {
          this.phoneFeedback(error.message);
          void this.poll();
          return;
        }
        this.failed(error);
        if (action === 'error' && session === this.session && this.state()?.play === play && this.mediaPlay > play) {
          // The request may have reached the server. Reconcile with its next snapshot.
          this.mediaPlay = 0;
          void this.poll();
        }
      }
    });
  }
  toggleMute() {
    if (this.helpers.isTvBrowser()) return;
    this.setMuted(!this.muted());
  }
  private setMuted(muted: boolean) {
    this.userMuted = muted;
    this.player.setMuted(muted);
    this.muted.set(muted);
    this.playbackCheck.schedule();
  }
  private playbackSuspended(): boolean {
    return !!this.panel() || this.remote.isMenuOpen() || this.remote.shouldPause() ||
      this.modalState.isAnyModalOpen() || this.phone.pairingOpen();
  }

  private readPlayback(): PlaybackSample | undefined {
    if (!this.active || !this.host || document.hidden || this.connectionInterrupted() ||
        navigator.onLine === false || this.playbackSuspended()) return;
    const audio = this.player.playbackState();
    if (!audio) return;
    if (!audio.playing) return audio.stalled ? 'play' : 'waiting';
    this.playbackRecovery.set(false);
    if (Number.isFinite(audio.volume) && audio.volume >= 0 && audio.volume <= 100) {
      this.volumeLevel.set(audio.volume);
    }
    this.muted.set(audio.muted);
    if (!audio.muted) return 'playing';
    return this.userMuted || !this.hostRemoteConnected() ? 'muted' : 'sound';
  }

  adjustVolume(step: number) {
    const level = Math.max(0, Math.min(100, this.volumeLevel() + step));
    this.player.setVolume(level);
    this.volumeLevel.set(level);
    this.playbackCheck.schedule();
    this.showVolume.set(true);
    clearTimeout(this.volumeTimer);
    this.volumeTimer = window.setTimeout(() => this.showVolume.set(false), 2000);
  }
  resume(notice: 'play' | 'sound' = 'play') {
    if (notice === 'sound' || !this.userMuted) this.setMuted(false);
    if (notice === 'sound') return;
    const state = this.state();
    this.playbackCheck.schedule();
    if (!this.player.resume() && state?.now.id) {
      void this.player
        .load(this.screen.nativeElement, state.now.id, state.play)
        .catch((error) => this.failed(error));
    }
  }
  async showInvite(open=true) {
    const session = this.session;
    if (!session) return;
    if(open) this.openPanel('invite');
    if (this.invite() || this.loadingInviteFor === session) return;
    this.loadingInviteFor = session;
    try {
      const invite = await request<{ url: string; qr: string }>(
        session.code + '/invite', 'POST', { origin: location.origin }, session.token,
      );
      if (this.active && this.session === session) this.invite.set(invite);
    } catch (error) {
      if (this.active && this.session === session) this.failed(error);
    } finally {
      if (this.loadingInviteFor === session) this.loadingInviteFor = undefined;
    }
  }
  async share() {
    const url = this.invite()?.url;
    if (!url) return;
    try {
      if (navigator.share) {
        const qr = this.invite()?.qr;
        if (qr && navigator.canShare) {
          const blob = await (await fetch(qr)).blob();
          const file = new File([blob],'nmtv-party.png',{type:'image/png'});
          const data = {files:[file],url,title:'Join my NMTV party'};
          if (navigator.canShare(data)) { await navigator.share(data); return; }
        }
        await navigator.share({url,title:'Join my NMTV party'});
      }
      else if (navigator.clipboard) {
        await navigator.clipboard.writeText(url);
        if (this.panel() === 'invite') this.copyFeedback.show();
      } else this.openPanel('invite');
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) this.failed(error);
    }
  }
  openPanel(panel: 'invite' | 'exit' | 'refresh') {
    if (!this.panel()) this.returnFocus = document.activeElement as HTMLElement;
    this.copyFeedback.reset();
    this.panel.set(panel);
    setTimeout(() => {
      const dialog = document.querySelector('.dialog');
      const initial = dialog?.querySelector<HTMLButtonElement>('[data-dialog-focus]')
        ?? dialog?.querySelector<HTMLButtonElement>('.nmtv-dialog-close');
      initial?.focus();
    });
  }
  closePanel() {
    this.copyFeedback.reset();
    this.panel.set(null);
    setTimeout(() => this.returnFocus?.focus());
  }
  leave(target = '/') {
    void this.router.navigateByUrl(target, { state: { partyResume: !!this.session && this.host && !this.powerExit } });
  }
  canLeave(): boolean | Promise<boolean> {
    if (!this.host || !this.session) return true;
    if (this.exitDecision) return false;
    this.openPanel('exit');
    return new Promise((resolve) => {
      this.exitDecision = resolve;
    });
  }
  async confirmExit(yes: boolean) {
    if (yes && this.session) {
      if (this.busy()) return;
      this.busy.set(true);
      try {
        await request(this.session.code, 'DELETE', undefined, this.session.token);
        this.track('Room Ended');
        this.reset();
      } catch (error) {
        this.failed(error);
        if (this.session) yes = false;
      } finally {
        this.busy.set(false);
      }
    }
    this.powerExit=false;
    this.closePanel();
    this.exitDecision?.(yes);
    this.exitDecision = undefined;
  }
  @HostListener('window:keydown', ['$event'])
  key(event: KeyboardEvent) {
    if (!this.host || this.remote.isMenuOpen() || this.modalState.isAnyModalOpen()) return;
    if (!this.state()) {
      if (event.key === 'Enter' && event.target === document) {
        event.preventDefault();
        void this.enter();
      }
      return;
    }
    if (isBackKey(event)) {
      event.preventDefault();
      if (this.panel() === 'exit') void this.confirmExit(false);
      else if (this.panel()==='refresh') void this.refreshDecision(false);
      else if (this.panel()) this.closePanel();
      else this.leave();
    } else if (event.key === ' ' && !this.panel()) {
      event.preventDefault();
      event.stopImmediatePropagation(); this.remote.setMenuOpen(true);
    } else if (event.key.startsWith('Arrow')) {
      event.preventDefault();
      if (!this.panel() && this.state()?.phase==='lobby') { document.querySelector<HTMLButtonElement>('.party-begin')?.focus(); return; }
      if (!this.panel() && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
        this.leave(event.key === 'ArrowUp' ? '/rock' : '/2000s');
        return;
      }
      if (!this.panel()) { this.adjustVolume(event.key === 'ArrowRight' ? 5 : -5); return; }
      const scope = '.dialog';
      const buttons = Array.from(
        document.querySelectorAll<HTMLButtonElement>(scope + ' button:not(:disabled)'),
      ).filter((b) => b.offsetParent !== null);
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      const delta = ['ArrowRight', 'ArrowDown'].includes(event.key) ? 1 : -1;
      buttons[(index + delta + buttons.length) % buttons.length]?.focus();
    } else if (event.key === 'Enter' && event.target === document) {
      event.preventDefault();
      (document.activeElement as HTMLElement)?.click();
    }
  }
  ngOnDestroy() {
    clearTimeout(this.phoneFeedbackTimer);
    if (this.host && this.phone.enabled) {
      this.playback.dismissNotice();
      this.phone.update({
        ...partyDisplay(null), feedback: '',
        mode: 'remote', participants: 0, voteCount: 0, tuning: false, roomCode: '', invite: '', options: [], shuffled: false, ballot: '', vote: null,
        title: '', videoId: '', lyrics: '', partyCaptions: false,
      });
    }
    this.guestLeft();
    this.stopTuning();
    this.remote.setMenuOpen(false);
    this.active = false;
    clearInterval(this.timer);
    clearTimeout(this.countdownTimer);
    clearTimeout(this.noticeTimer);
    clearTimeout(this.volumeTimer);
    if (this.host) this.playbackCheck.reset();
    clearTimeout(this.maskTimer);
    clearTimeout(this.lockTimer);
    this.player.dispose();
  }
}
