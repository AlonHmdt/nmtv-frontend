import { phoneRemoteEnabled } from '../../environments/phone-remote';
import { Injectable, OnDestroy, signal } from '@angular/core';
import { Subject } from 'rxjs';
import { environment } from '../../environments/environment';
import { RemoteAction, RemoteCommand, RemoteState } from './protocol';

type Role = 'tv' | 'phone';
type Status = 'idle' | 'connecting' | 'pending' | 'connected' | 'reconnecting' | 'lost' | 'expired' | 'declined';
type Prompt = 'waiting' | 'scan' | 'confirm' | 'approving' | 'expired' | 'connected' | 'lost';

type ServerMessage =
  | { type: 'created'; token: string }
  | { type: 'invite'; invite: string }
  | { type: 'pending'; code: string }
  | { type: 'paired'; token: string; state: RemoteState }
  | { type: 'state'; state: RemoteState }
  | ({ type: 'command' } & RemoteCommand)
  | { type: 'ended'; reason: string }
  | { type: 'expired' | 'offline' | 'online' };

function socketUrl(): string {
  if (environment.production) return new URL('/ws/remote', environment.backendUrl).href.replace(/^https:/, 'wss:');
  const host = environment.backendUrl === '/api' ? location.host : location.hostname + ':3001';
  return (location.protocol === 'https:' ? 'wss://' : 'ws://') + host + '/ws/remote';
}

@Injectable({providedIn: 'root'})
export class RemoteService implements OnDestroy {
  readonly enabled = phoneRemoteEnabled;
  readonly state = signal<RemoteState>({off: true});
  readonly status = signal<Status>('idle');
  readonly paired = signal(false);
  readonly online = signal(false);
  readonly pairingOpen = signal(false);
  readonly prompt = signal<Prompt>('waiting');
  readonly code = signal('');
  readonly invite = signal('');
  private readonly incoming = new Subject<RemoteCommand>();
  readonly commands = this.incoming.asObservable();

  private role?: Role;
  private socket?: WebSocket;
  private ready = false;
  private token = '';
  private claim = '';
  private attempts = 0;
  private timeout?: number;
  private peerTimeout?: number;
  private tvState: RemoteState = {off: true};

  // Only a previously approved session can cause a connection on page load.
  startTV(): void {
    if (!this.enabled || this.role === 'tv') return;
    this.stop();
    this.role = 'tv';
    this.state.set(this.tvState);
    this.restore();
  }

  startPhone(invite: string): void {
    if (!this.enabled) return;
    this.stop();
    this.role = 'phone';
    this.tvState = {off: true};
    this.state.set({});
    if (!invite) return this.restore();
    this.claim = invite;
    this.connect();
  }

  private restore(): void {
    try {
      this.token = sessionStorage.getItem('nmtv.remote.' + this.role) || '';
    } catch { /* Storage may be disabled. Pairing still works in memory. */ }
    if (!this.token) return;
    this.paired.set(true);
    this.connect();
  }

  private remember(token: string): void {
    const key = 'nmtv.remote.' + this.role;
    try {
      if (token) sessionStorage.setItem(key, token);
      else if (this.token === sessionStorage.getItem(key)) sessionStorage.removeItem(key);
    } catch { /* Continue using the in-memory session. */ }
    this.token = token;
  }

  openPairing(): void {
    if (!this.enabled || this.pairingOpen()) return;
    this.startTV();
    this.pairingOpen.set(true);
    if (this.paired()) {
      this.prompt.set(this.ready ? 'connected' : this.status() === 'lost' ? 'lost' : 'waiting');
    } else {
      this.newInvite();
    }
  }

  newInvite(): void {
    if (this.role !== 'tv' || !this.pairingOpen()) return;
    this.clearPrompt();
    if (!this.paired()) this.status.set('connecting');
    if (this.ready) this.write({type: 'invite'});
    else this.retry();
  }

  approve(displayedCode: string): boolean {
    if (!this.pairingOpen() || this.prompt() !== 'confirm' || !displayedCode ||
        displayedCode !== this.code() || !this.write({type: 'approve', code: displayedCode})) return false;
    this.code.set('');
    this.prompt.set('approving');
    return true;
  }

  closePairing(): void {
    if (!this.pairingOpen()) return;
    this.pairingOpen.set(false);
    if (this.prompt() === 'approving') return;
    if (this.ready && this.prompt() !== 'connected') {
      this.write({type: this.code() ? 'decline' : 'cancel'});
    }
    this.clearPrompt();
    if (!this.paired()) this.stop();
  }

  private clearPrompt(): void {
    this.invite.set('');
    this.code.set('');
    this.prompt.set('waiting');
  }

  update(patch: RemoteState): void {
    if (!this.enabled || this.role === 'phone') return;
    const keys = Object.keys(patch) as (keyof RemoteState)[];
    if (keys.every(key => {
      const before = this.tvState[key], after = patch[key];
      return before === after || (Array.isArray(before) && Array.isArray(after) &&
        before.length === after.length && before.every((value, i) => value === after[i]));
    })) return;
    this.tvState = {...this.tvState, ...patch};
    this.state.set(this.tvState);
    if (this.ready) this.write({type: 'state', state: patch});
  }

  send(action: RemoteAction, value?: string): void {
    // Never queue a playback action across a network outage.
    if (this.role === 'phone' && this.online()) this.write({type: 'command', action, value});
  }

  private write(message: object): boolean {
    if (this.socket?.readyState !== WebSocket.OPEN) return false;
    this.socket.send(JSON.stringify(message));
    return true;
  }

  private connect(): void {
    this.closeSocket();
    this.clearPrompt();
    this.status.set(this.token ? 'reconnecting' : 'connecting');
    let socket: WebSocket;
    try {
      socket = new WebSocket(socketUrl());
    } catch {
      this.dropped();
      return;
    }
    this.socket = socket;
    this.timeout = window.setTimeout(() => this.dropped(), 15000);
    socket.onopen = () => {
      if (socket !== this.socket) return;
      this.write(this.token ? {type: 'resume', token: this.token} :
        this.role === 'tv' ? {type: 'create'} : {type: 'claim', invite: this.claim});
    };
    socket.onmessage = event => {
      if (socket !== this.socket) return;
      let message: ServerMessage;
      try { message = JSON.parse(event.data); } catch { return; }
      if (message?.type) this.receive(message);
    };
    socket.onclose = () => {
      if (socket === this.socket) this.dropped();
    };
  }

  private receive(message: ServerMessage): void {
    switch (message.type) {
      case 'created':
        if (this.role !== 'tv') return;
        this.token = message.token;
        this.ready = true;
        clearTimeout(this.timeout);
        this.write({type: 'state', state: this.tvState});
        break;
      case 'invite':
        if (this.role !== 'tv' || !this.pairingOpen() || !['waiting', 'scan'].includes(this.prompt())) return;
        this.invite.set(message.invite);
        this.prompt.set('scan');
        this.attempts = 0;
        break;
      case 'pending':
        if (!/^\d{4}$/.test(message.code)) return;
        if (this.role === 'tv') {
          if (!this.pairingOpen() || this.prompt() !== 'scan') return;
          this.invite.set('');
          this.prompt.set('confirm');
        } else {
          clearTimeout(this.timeout);
          this.claim = '';
        }
        if (!this.paired()) this.status.set('pending');
        this.code.set(message.code);
        break;
      case 'paired':
        clearTimeout(this.timeout);
        if (this.prompt() === 'approving') this.pairingOpen.set(false);
        this.ready = true;
        this.attempts = 0;
        this.claim = '';
        this.remember(message.token);
        this.clearPrompt();
        this.paired.set(true);
        this.setPeer(true);
        this.prompt.set('connected');
        if (this.role === 'phone') {
          // The relay snapshot may predate the outage. The display checks again after pairing.
          this.state.set(message.state.notice ? {...message.state, notice: ''} : message.state);
        }
        else this.write({type: 'state', state: this.tvState});
        break;
      case 'command':
        if (this.role === 'tv' && this.online()) {
          this.incoming.next({action: message.action, value: message.value});
        }
        break;
      case 'state':
        if (this.role === 'phone' && this.paired()) this.state.update(s => ({...s, ...message.state}));
        break;
      case 'online':
      case 'offline':
        this.setPeer(message.type === 'online');
        break;
      case 'expired':
        if (!this.paired()) {
          // Don't keep an unused QR socket alive on an unattended screen.
          this.write({type: 'disconnect'});
          this.closeSocket();
          this.token = '';
          this.status.set('expired');
        }
        this.clearPrompt();
        this.prompt.set('expired');
        break;
      case 'ended':
        if (message.reason === 'busy') return this.dropped();
        this.end(message.reason === 'declined' ? 'declined' : 'expired');
        break;
    }
  }

  private setPeer(online: boolean): void {
    clearTimeout(this.peerTimeout);
    this.online.set(online);
    if (!online && this.role === 'phone' && this.state().notice) {
      this.state.update(state => ({...state, notice: ''}));
    }
    this.status.set(online ? 'connected' : 'reconnecting');
    if (!online) this.peerTimeout = window.setTimeout(() => this.status.set('lost'), 30000);
  }

  private dropped(): void {
    this.closeSocket();
    this.clearPrompt();
    // A pending claim is single-use. Replaying it cannot restore a pending approval.
    if (this.role === 'phone' && !this.token && !this.claim) return this.end('expired');
    if (++this.attempts > 6) {
      this.status.set('lost');
      this.prompt.set('lost');
      return;
    }
    this.status.set('reconnecting');
    const delay = Math.min(10000, 500 * 2 ** (this.attempts - 1));
    this.timeout = window.setTimeout(() => this.connect(), delay * (0.8 + Math.random() * 0.4));
  }

  retry(): void {
    if (!this.role || !(this.token || this.claim || this.pairingOpen())) return;
    this.attempts = 0;
    this.connect();
  }

  private closeSocket(): void {
    clearTimeout(this.timeout);
    clearTimeout(this.peerTimeout);
    const socket = this.socket;
    this.socket = undefined;
    this.ready = false;
    this.online.set(false);
    socket?.close(1000);
  }

  disconnect(): void {
    if (this.ready) this.write({type: 'disconnect'});
    this.pairingOpen.set(false);
    this.end('expired');
  }

  private end(status: 'expired' | 'declined'): void {
    const role = this.role;
    const reopen = this.pairingOpen();
    this.remember('');
    this.stop();
    this.role = role;
    this.status.set(status);
    if (reopen) {
      this.pairingOpen.set(true);
      this.prompt.set('expired');
    }
  }

  // Route teardown preserves the approved role's token for a later resume.
  stop(): void {
    this.closeSocket();
    if (this.role === 'phone') this.state.set({});
    this.role = undefined;
    this.attempts = 0;
    this.claim = this.token = '';
    this.paired.set(false);
    this.pairingOpen.set(false);
    this.clearPrompt();
    this.status.set('idle');
  }

  ngOnDestroy(): void {
    this.stop();
    this.incoming.complete();
  }
}
