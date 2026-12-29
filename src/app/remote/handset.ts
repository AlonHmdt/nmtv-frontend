import { hostBallot } from '../party/party-handset';
import { BallotPanel } from '../party/ballot-panel';
import { PartyChannels } from '../components/party-intro/party-channels';
import { HandsetLyrics } from './handset-lyrics';
import { RemotePress } from '../remote/remote-press';
import { ExpandLyrics } from '../remote/expand-lyrics';
import { Router } from '@angular/router';
import { RemoteMix } from './remote-mix';
import { Component, ElementRef, HostListener, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { AboutModalComponent } from '../components/about-modal/about-modal.component';
import { InstallModalComponent } from '../components/install-modal/install-modal.component';
import { CopyFeedbackComponent, createCopyFeedback } from '../components/copy-feedback/copy-feedback.component';
import { PartyInviteDetailsComponent } from '../components/party-invite/party-invite-details.component';
import { getNavigationChannels } from '../models/video.model';
import { buildShareLink, toShareableChannel } from '../utils/share-link.utils';
import { consumeInvitation } from './invitation';
import { PwaService } from '../services/pwa.service';
import { RemoteService } from './remote.service';
import { RotatePhone } from './rotate-phone';
import { PLAYBACK_CONFIRMATION_TEXT, RemoteAction, remoteConfirmKey } from './protocol';

@Component({
  selector:'app-handset',
  imports:[BallotPanel, PartyChannels, RemotePress, HandsetLyrics, ExpandLyrics, RotatePhone, RemoteMix, AboutModalComponent, InstallModalComponent, CopyFeedbackComponent, PartyInviteDetailsComponent],
  templateUrl:'./handset.html',
  styleUrls:['./remote-preview.scss','./remote-song.scss','./remote-states.scss']
})
export class Handset {
  private readonly router = inject(Router);
  readonly remote = inject(RemoteService);
  readonly pwa = inject(PwaService);
  readonly state = this.remote.state;
  private readonly pendingBallot = signal('');
  readonly voting = computed(() => !!this.pendingBallot() && this.pendingBallot() === this.state().ballot);
  readonly partyView = computed(() => hostBallot(this.state()));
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
  private readonly copyFeedback = createCopyFeedback();
  readonly copied = this.copyFeedback.visible;
  readonly prompt = signal<'disconnect'|'power'|'invite'|'end'|'share'|'setup'|'mix'|'lyrics'|'power-menu'>('disconnect');
  readonly modal = viewChild.required<ElementRef<HTMLDialogElement>>('modal');
  readonly notice = signal<{message:string;confirmOnTv:boolean} | null>(null);
  protected readonly confirmKey = computed(() => remoteConfirmKey(this.state().device));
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
    const suspended = this.hiddenAt && (this.mode() === 'party' || Date.now() - this.hiddenAt > 20000);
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
    effect(cleanup => {
      if (!this.pendingBallot()) return;
      if (!this.voting() || this.reconnecting() || this.feedback()) {
        this.pendingBallot.set('');
        return;
      }
      const timer = setTimeout(() => this.pendingBallot.set(''), 5000);
      cleanup(() => clearTimeout(timer));
    });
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
      if (action === 'setup') this.showNotice('Finish setup on your TV.');
      else if (action) this.showNotice(PLAYBACK_CONFIRMATION_TEXT[action], action === 'play' ? 0 : 10000, true);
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
    this.copyFeedback.reset();
    this.prompt.set(kind);
    this.modal().nativeElement.showModal();
  }

  closeDialog() {
    this.copyFeedback.reset();
    this.prompt.set('disconnect');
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
    if (!this.remote.online() || this.voting() || this.state().tuning || !ballot || choice === vote) return;
    this.pendingBallot.set(ballot);
    this.send('partyVote', ballot + ':' + (choice ?? 'x'));
  }

  async shareInvite() {
    const url = this.invite();
    if (!url) return;
    const dialog = this.modal().nativeElement;
    if (navigator.share) {
      try { await navigator.share({url, title:'Join my NMTV party'}); return; }
      catch (e) { if (e instanceof Error && e.name === 'AbortError') return; }
    }
    try {
      await navigator.clipboard.writeText(url);
      if (dialog.open && this.prompt() === 'invite') this.copyFeedback.show();
    }
    catch {
      const link = dialog.querySelector('a');
      if (link) window.getSelection()?.selectAllChildren(link);
    }
  }

  async share() {
    if (navigator.share) {
      try { await navigator.share({url:this.shareUrl(),title:'NMTV'}); return; }
      catch (e) { if (e instanceof Error && e.name === 'AbortError') return; }
    }
    this.showDialog('share');
  }

  async copyLink() {
    const dialog = this.modal().nativeElement;
    try {
      await navigator.clipboard.writeText(this.shareUrl());
      if (dialog.open && this.prompt() === 'share') this.copyFeedback.show();
    }
    catch { dialog.querySelector('input')?.select(); }
  }

  showNotice(message:string, duration=10000, confirmOnTv=false) {
    this.dismissNotice();
    this.notice.set({message,confirmOnTv});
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
