import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PlaybackRemoteService } from './playback-remote.service';
import { RemotePairingComponent } from './remote-pairing.component';
import { RemoteService } from './remote.service';

class Socket {
  static OPEN = 1;
  static all: Socket[] = [];
  readyState = 0;
  sent: object[] = [];
  onopen?: () => void;
  onmessage?: (event: {data: string}) => void;
  onclose?: () => void;
  constructor(readonly url: string) { Socket.all.push(this); }
  open() { this.readyState = 1; this.onopen?.(); }
  send(data: string) { this.sent.push(JSON.parse(data)); }
  receive(message: object) { this.onmessage?.({data: JSON.stringify(message)}); }
  close() { this.readyState = 3; this.onclose?.(); }
}

describe('Remote pairing', () => {
  const original = window.WebSocket;
  let service: RemoteService;
  function clearTokens() {
    sessionStorage.removeItem('nmtv.remote.tv');
    sessionStorage.removeItem('nmtv.remote.phone');
  }

  beforeEach(() => {
    window.WebSocket = Socket as unknown as typeof WebSocket;
    Socket.all = [];
    clearTokens();
    service = new RemoteService();
  });

  afterEach(() => {
    service.ngOnDestroy();
    clearTokens();
    window.WebSocket = original;
  });

  function startPairing() {
    service.openPairing();
    const socket = Socket.all[0];
    socket.open();
    socket.receive({type: 'created', token: 'screen'});
    socket.receive({type: 'invite', invite: 'single-use'});
    return socket;
  }

  it('caches the TV state without opening a socket until invited', () => {
    service.startTV();
    service.update({volume: 10});
    expect(Socket.all.length).toBe(0);
    const socket = startPairing();
    expect(socket.url).toBe('ws://' + location.hostname + ':3001/ws/remote');
    expect(socket.sent).toEqual([{type: 'create'}, {type: 'state', state: {off: true, volume: 10}}]);
    service.update({options: ['A', 'B']});
    service.update({options: ['A', 'B']});
    expect(socket.sent.length).toBe(3);
    expect(sessionStorage.getItem('nmtv.remote.tv')).toBeNull();
    service.closePairing();
    expect(socket.sent.at(-1)).toEqual({type: 'cancel'});
    expect(socket.readyState).toBe(3);
  });

  it('bounds retries on stalled connections and allows a fresh attempt', () => {
    jasmine.clock().install();
    try {
      service.openPairing();
      jasmine.clock().tick(180000);
      expect(service.status()).toBe('lost');
      expect(Socket.all.length).toBe(7);
      service.retry();
      expect(Socket.all.length).toBe(8);
      service.closePairing();
      jasmine.clock().tick(60000);
      expect(Socket.all.length).toBe(8);
    } finally {
      jasmine.clock().uninstall();
    }
  });

  it('only approves the current code once and keeps the first phone if replacement is declined', () => {
    let socket = startPairing();
    socket.receive({type: 'pending', code: '0020'});
    socket.receive({type: 'expired'});
    expect(service.approve('0020')).toBeFalse();
    expect(socket.readyState).toBe(3);
    service.newInvite();
    socket = Socket.all[1];
    socket.open();
    socket.receive({type: 'created', token: 'screen'});
    socket.receive({type: 'invite', invite: 'fresh'});
    socket.receive({type: 'pending', code: '3843'});
    expect(service.invite()).toBe('');
    expect(service.approve('0020')).toBeFalse();
    expect(service.approve('3843')).toBeTrue();
    expect(service.approve('3843')).toBeFalse();
    expect(socket.sent.at(-1)).toEqual({type: 'approve', code: '3843'});
    expect(service.paired()).toBeFalse();
    socket.receive({type: 'paired', token: 'screen', state: {}});
    expect(service.pairingOpen()).toBeFalse();
    expect(sessionStorage.getItem('nmtv.remote.tv')).toBe('screen');
    service.openPairing();
    expect(service.prompt()).toBe('connected');
    service.newInvite();
    socket.receive({type: 'invite', invite: 'replacement'});
    socket.receive({type: 'pending', code: '1242'});
    service.closePairing();
    expect(socket.sent.at(-1)).toEqual({type: 'decline'});
    expect(service.online()).toBeTrue();
    service.disconnect();
    expect(socket.sent.at(-1)).toEqual({type: 'disconnect'});
    expect(sessionStorage.getItem('nmtv.remote.tv')).toBeNull();
    expect(service.pairingOpen()).toBeFalse();
  });

  it('keeps phone credentials separate and drops commands while offline', () => {
    sessionStorage.setItem('nmtv.remote.tv', 'screen');
    service.startPhone('');
    expect(Socket.all.length).toBe(0);
    service.startPhone('secret');
    const phone = Socket.all[0];
    phone.open();
    expect(phone.sent).toEqual([{type: 'claim', invite: 'secret'}]);
    expect(phone.url).not.toContain('secret');
    phone.receive({type: 'pending', code: '0007'});
    expect(service.code()).toBe('0007');
    service.send('mute');
    expect(phone.sent.length).toBe(1);
    phone.receive({type: 'paired', token: 'handset', state: {volume: 44}});
    service.update({volume: 70});
    phone.receive({type: 'state', state: {muted: true}});
    expect(service.state()).toEqual({volume: 44, muted: true});
    phone.receive({type: 'offline'});
    service.send('mute');
    phone.receive({type: 'online'});
    service.send('tune', 'rock');
    expect(phone.sent.slice(1)).toEqual([{type: 'command', action: 'tune', value: 'rock'}]);
    phone.receive({type: 'ended', reason: 'replaced'});
    expect(service.state()).toEqual({});
    expect(sessionStorage.getItem('nmtv.remote.phone')).toBeNull();
    expect(sessionStorage.getItem('nmtv.remote.tv')).toBe('screen');
  });

  it('resumes after jittered backoff and ignores events from the old socket', () => {
    jasmine.clock().install();
    try {
      sessionStorage.setItem('nmtv.remote.phone', 'handset');
      service.startPhone('');
      const old = Socket.all[0];
      old.open();
      old.receive({type: 'paired', token: 'handset', state: {}});
      old.close();
      expect(service.status()).toBe('reconnecting');
      expect(service.paired()).toBeTrue();
      jasmine.clock().tick(300);
      expect(Socket.all.length).toBe(1);
      jasmine.clock().tick(400);
      const next = Socket.all[1];
      next.open();
      expect(next.sent).toEqual([{type: 'resume', token: 'handset'}]);
      next.receive({type: 'paired', token: 'handset', state: {title: 'Fresh', notice:'play'}});
      old.receive({type: 'ended', reason: 'superseded'});
      expect(service.state().title).toBe('Fresh');
      expect(service.state().notice).toBe('');
      next.receive({type:'state', state:{notice:'sound'}});
      expect(service.state().notice).toBe('sound');
      next.receive({type:'offline'});
      next.receive({type:'online'});
      expect(service.state().notice).toBe('');
      next.close();
      service.stop();
      jasmine.clock().tick(30000);
      expect(Socket.all.length).toBe(2);
    } finally {
      jasmine.clock().uninstall();
    }
  });

  it('defaults to Decline and supports Android TV Select without exposing a simulated scan', () => {
    TestBed.configureTestingModule({providers: [
      provideZonelessChangeDetection(),
      {provide: RemoteService, useValue: service},
      {provide: PlaybackRemoteService, useValue: {fullscreen: signal(false), canFullscreen: () => true}}
    ]});
    const fixture = TestBed.createComponent(RemotePairingComponent);
    const allow = jasmine.createSpy('allow');
    fixture.componentInstance.allowed.subscribe(allow);
    const socket = startPairing();
    fixture.detectChanges();
    const dialog: HTMLDialogElement = fixture.nativeElement.querySelector('dialog');
    expect(dialog.open).toBeTrue();
    expect(dialog.querySelectorAll('button').length).toBe(1);
    socket.receive({type: 'pending', code: '1037'});
    fixture.detectChanges();
    expect(dialog.querySelector('.nmtv-pairing-code')?.textContent).toBe('1037');
    expect(document.activeElement?.textContent).toBe('Decline');
    dialog.querySelector<HTMLButtonElement>('.check')!.click();
    dialog.querySelector<HTMLButtonElement>('[data-primary]')!.focus();
    document.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowRight'}));
    document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter'}));
    expect(socket.sent.at(-1)).toEqual({type: 'approve', code: '1037'});
    expect(allow).toHaveBeenCalledOnceWith(true);
    socket.receive({type: 'paired', token: 'screen', state: {}});
    fixture.detectChanges();
    expect(dialog.open).toBeFalse();
  });
});
