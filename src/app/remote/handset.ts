import { HandsetLyrics } from './handset-lyrics';
import { RemotePress } from '../remote/remote-press';
import { ExpandLyrics } from '../remote/expand-lyrics';
import { Router } from '@angular/router';
import { RemoteMix } from './remote-mix';
import { Component, ElementRef, HostListener, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { AboutModalComponent } from '../components/about-modal/about-modal.component';
import { InstallModalComponent } from '../components/install-modal/install-modal.component';
import { getNavigationChannels } from '../models/video.model';
import { buildShareLink, toShareableChannel } from '../utils/share-link.utils';
import { consumeInvitation } from './invitation';
import { RemoteService } from './remote.service';
import { RotatePhone } from './rotate-phone';
import { RemoteAction } from './protocol';

@Component({
  selector:'app-handset',
  imports:[RemotePress, HandsetLyrics, ExpandLyrics, RotatePhone, RemoteMix, AboutModalComponent, InstallModalComponent],
  templateUrl:'./handset.html',
  styleUrls:['./remote-preview.scss','./remote-song.scss','./remote-states.scss']
})
export class Handset {
  private readonly router = inject(Router);
  readonly remote = inject(RemoteService);
  readonly state = this.remote.state;
  readonly channels = getNavigationChannels(false);
  readonly reconnecting = computed(() => this.remote.status() === 'reconnecting');
  readonly mode = computed(() => {
    const status = this.remote.status();
    if (status === 'connecting' || status === 'pending') return 'pair';
    if (status !== 'connected' && !(status === 'reconnecting' && this.remote.paired())) return 'offline';
    if (this.state().off) return 'off';
    const mode = this.state().mode;
    return mode === 'party' || mode === 'lobby' ? mode : 'remote';
  });
  readonly choosingParty = computed(() => this.state().mode === 'intro');
  readonly guestQr = signal('');
  readonly copied = signal(false);
  readonly prompt = signal<'disconnect'|'power'|'invite'|'end'|'share'|'setup'|'mix'>('disconnect');
  readonly modal = viewChild.required<ElementRef<HTMLDialogElement>>('modal');
  readonly notice = signal<{message:string;pressEnter:boolean} | null>(null);
  private noticeTimer?:number;
  private transferTimer?:number;
  private transfer = '';
  private hiddenAt = 0;

  @HostListener('document:visibilitychange')
  wake() {
    if (document.hidden) {
      this.hiddenAt = Date.now();
      return;
    }
    // A mobile browser can freeze a socket without dispatching a close event.
    const suspended = this.hiddenAt && Date.now() - this.hiddenAt > 20000;
    this.hiddenAt = 0;
    if (this.remote.paired() && (suspended || this.remote.status() === 'lost')) this.remote.retry();
  }

  @HostListener('window:online')
  retryOnline() {
    if (this.remote.paired() && !this.remote.online()) this.remote.retry();
  }
  readonly shareUrl = computed(() => buildShareLink('https://nmtv.online',toShareableChannel(this.state().channel),this.state().videoId));
  readonly lyricsUrl = computed(() => {
    const url = this.state().lyrics;
    if (url && /^https:\/\/genius\.com\//i.test(url)) return url;
    return 'https://genius.com/search?q=' + encodeURIComponent(this.state().title || '');
  });
  private readonly currentNotice = computed(() => this.state().notice);
  readonly invite = computed(() => {
    const url = this.state().invite;
    return url && this.validInvite(url) ? url : '';
  });
  private readonly feedback = computed(() => this.state().feedback);

  constructor() {
    this.remote.startPhone(consumeInvitation());
    effect(onCleanup => {
      const url = this.invite();
      this.guestQr.set('');
      if (!url) return;
      let active = true;
      onCleanup(() => {active = false;});
      import('qrcode').then(qr => qr.default.toDataURL(url,{width:396,margin:4}))
        .then(data => { if (active) this.guestQr.set(data); })
        .catch(() => { /* The room code remains usable. */ });
    });
    effect(() => {
      const action = this.currentNotice();
      this.dismissNotice();
      if (action) this.showNotice({
        fullscreen:'for fullscreen', sound:'for sound', play:'to start playback', setup:'Finish setup on your TV.'
      }[action],action === 'play' ? 0 : 10000,action !== 'setup');
    });
    effect(() => {
      const message = this.feedback();
      if (message) this.showNotice(message,3000);
    });
    effect(() => {
      const mode = this.mode();
      const online = this.remote.online();
      untracked(() => {
        this.modal().nativeElement.close();
        if (!online || mode === 'off') this.dismissNotice();
        if (this.transfer && (mode === 'off' || mode === 'offline')) this.finishTransfer();
      });
    });
  }

  private validInvite(url:string) {
    try {
      const link = new URL(url);
      return [location.origin,'https://nmtv.online'].includes(link.origin) &&
        link.pathname === '/party' && /^#[A-Z2-9]{6}$/.test(link.hash);
    } catch { return false; }
  }

  send(action:RemoteAction,value?:string) {
    if (this.remote.online()) this.remote.send(action,value);
  }

  showDialog(kind:ReturnType<typeof this.prompt>) {
    this.prompt.set(kind);
    this.modal().nativeElement.showModal();
  }

  confirmExit() {
    if (this.prompt() === 'disconnect') this.remote.disconnect();
    else this.send('partyEnd');
  }

  watch() {
    const target = toShareableChannel(this.state().channel);
    this.transfer = target ? '/' + target : '/';
    if (!this.remote.online() || this.mode() === 'off') return this.finishTransfer();
    // Wait for TV shutdown before releasing the controller socket.
    clearTimeout(this.transferTimer);
    this.send('watch');
    this.transferTimer = window.setTimeout(() => {
      if (!this.transfer) return;
      this.transfer = '';
      this.showNotice('Could not confirm shutdown. Check the TV and try again.', 5000);
    }, 10000);
  }

  private finishTransfer() {
    if (!this.transfer) return;
    clearTimeout(this.transferTimer);
    const path = this.transfer;
    this.transfer = '';
    this.remote.disconnect();
    void this.router.navigateByUrl(path, { replaceUrl:true, state:{remoteWatch:true} });
  }

  vote(choice: number | null) {
    const {ballot, vote} = this.state();
    if (ballot && choice !== vote) this.send('partyVote', ballot + ':' + (choice ?? 'x'));
  }

  async shareInvite() {
    const url = this.invite();
    if (!url) return;
    if (navigator.share) {
      try { await navigator.share({url, title:'Join my NMTV party'}); return; }
      catch (e) { if (e instanceof Error && e.name === 'AbortError') return; }
    }
    try { await navigator.clipboard.writeText(url); this.copied.set(true); }
    catch {
      const link = this.modal().nativeElement.querySelector('a');
      if (link) window.getSelection()?.selectAllChildren(link);
    }
  }

  async share() {
    if (navigator.share) {
      try { await navigator.share({url:this.shareUrl(),title:'NMTV'}); return; }
      catch (e) { if (e instanceof Error && e.name === 'AbortError') return; }
    }
    this.copied.set(false);
    this.showDialog('share');
  }

  async copyLink() {
    try { await navigator.clipboard.writeText(this.shareUrl()); this.copied.set(true); }
    catch { this.modal().nativeElement.querySelector('input')?.select(); }
  }

  showNotice(message:string, duration=10000, pressEnter=false) {
    this.dismissNotice();
    this.notice.set({message,pressEnter});
    if (duration) this.noticeTimer = window.setTimeout(() => this.dismissNotice(), duration);
  }

  @HostListener('window:keydown.escape')
  dismissNotice() {
    clearTimeout(this.noticeTimer);
    this.notice.set(null);
  }

  ngOnDestroy() {
    clearTimeout(this.noticeTimer);
    clearTimeout(this.transferTimer);
    this.remote.stop();
  }
}
