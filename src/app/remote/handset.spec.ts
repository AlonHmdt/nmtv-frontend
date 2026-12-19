import { provideHttpClient } from '@angular/common/http';
import { provideZonelessChangeDetection, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { Handset } from './handset';
import { RemoteState } from './protocol';
import { RemoteService } from './remote.service';

describe('Phone remote', () => {
  let view: ComponentFixture<Handset>;
  const state = signal<RemoteState>({});
  const status = signal('connected');
  const online = signal(true);
  const phone = {
    startPhone: jasmine.createSpy(), stop: jasmine.createSpy(), disconnect: jasmine.createSpy(),
    retry: jasmine.createSpy(), send: jasmine.createSpy(), paired: () => true,
    code: () => '', status, state, online
  };
  const find = (selector: string) => view.nativeElement.querySelector(selector);
  const update = (patch: RemoteState) => {
    state.update(current => ({...current, ...patch}));
    view.detectChanges();
  };

  beforeEach(() => {
    TestBed.configureTestingModule({providers: [
      provideZonelessChangeDetection(), provideHttpClient(), provideRouter([]),
      { provide: RemoteService, useValue: phone }
    ]});
    phone.send.calls.reset();
    phone.disconnect.calls.reset();
    status.set('connected');
    online.set(true);
    state.set({channel:'rock', partyEnabled:true, mode:'remote', off:false});
    view = TestBed.createComponent(Handset);
    view.detectChanges();
  });

  it('keeps Party Mode beside the optional special and temporarily replaces channel keys', () => {
    expect(find('.party-key')).toBeTruthy();
    expect(find('.special-key')).toBeNull();
    update({special:'New Year'});
    expect(find('.special-key').textContent).toContain('New Year');
    update({mode:'intro', partyChannels:['rock','hiphop']});
    expect(find('.party-key')).toBeNull();
    const keys = view.nativeElement.querySelectorAll('app-party-channels button');
    expect(keys.length).toBe(5);
    expect(keys[1].textContent).toContain('Base');
    expect(keys[1].getAttribute('aria-pressed')).toBe('true');
    keys[1].click();
    expect(phone.send).toHaveBeenCalledWith('partyToggle', 'hiphop');
    update({partyChannels:['rock']});
    expect(keys[1].getAttribute('aria-pressed')).toBe('false');
    expect(keys[0].getAttribute('aria-disabled')).toBe('true');
    find('.accept').click();
    expect(phone.send).toHaveBeenCalledWith('partyEnter', undefined);
    update({mode:'remote'});
    expect(find('.accept')).toBeNull();
  });

  it('offers captions only to the party host and reflects the TV preference', () => {
    const button = () => find('[aria-label="Captions/Lyrics (YouTube)"]');
    expect(button()).toBeNull();
    update({mode: 'lobby'});
    expect(button().textContent).toContain('🤷Captions/Lyrics');
    expect(button().getAttribute('aria-pressed')).toBe('false');
    button().click();
    expect(phone.send).toHaveBeenCalledWith('partyCaptions', undefined);
    update({mode: 'party', partyCaptions: true});
    expect(button().getAttribute('aria-pressed')).toBe('true');
  });

  it('reports mute without highlighting the key on either handset', () => {
    for (const mode of ['remote', 'party'] as const) {
      update({mode, muted:true});
      expect(find('.mute').getAttribute('aria-pressed')).toBe('true');
      expect(find('.mute').classList.contains('active')).toBeFalse();
      find('.mute').click();
      expect(phone.send).toHaveBeenCalledWith('mute', undefined);
    }
  });

  it('uses the same tuning display when reconnecting to a party', async () => {
    update({mode:'party', ballot:'ABCDEF:4:2'});
    status.set('reconnecting');
    view.detectChanges();
    await new Promise(resolve => setTimeout(resolve, 350));
    view.detectChanges();
    expect(find('app-ballot-panel .lcd').textContent.trim()).toBe('Tuning in…');
  });

  it('shows the ballot total and blocks stale choices until the next song is ready', async () => {
    update({mode:'party', options:['First','Second'], ballot:'ABCDEF:4:2', voteCount:0});
    expect(find('.ballot-head span').textContent).toBe('Voting open');
    update({voteCount:1});
    expect(find('.ballot-head span').textContent).toBe('1 vote in');
    update({voteCount:2});
    expect(find('.ballot-head span').textContent).toBe('2 votes in');
    update({tuning:true});
    view.componentInstance.vote(1);
    expect(phone.send).not.toHaveBeenCalled();
    expect(find('app-ballot-panel .lcd')).toBeNull();
    await new Promise(resolve => setTimeout(resolve, 350));
    view.detectChanges();
    expect(find('app-ballot-panel .lcd').textContent).toContain('Tuning in');
    update({tuning:false, ballot:'ABCDEF:5:0', voteCount:0});
    await view.whenStable();
    expect(find('app-ballot-panel .lcd')).toBeNull();
  });

  it('binds host votes to the displayed room, round and revision and supports undo', () => {
    update({mode:'party', options:['First', 'Second'], ballot:'ABCDEF:4:2', vote:null});
    find('.option').click();
    expect(phone.send).toHaveBeenCalledWith('partyVote', 'ABCDEF:4:2:0');
    expect(find('.vote-receipt')).toBeNull();
    update({vote:0, ballot:'ABCDEF:4:3'});
    find('.vote-receipt button').click();
    expect(phone.send).toHaveBeenCalledWith('partyVote', 'ABCDEF:4:3:x');
    update({ballot:''});
    expect(find('.option').disabled).toBeTrue();
  });

  it('requires explicit host confirmation and hides fullscreen on the APK', () => {
    update({mode:'party', device:'apk', shuffled:true});
    expect(find('.bi-arrows-fullscreen')).toBeNull();
    expect(find('.host-actions button[disabled]')).toBeTruthy();
    find('button.exit').click();
    view.detectChanges();
    expect(phone.send).not.toHaveBeenCalled();
    find('dialog .nmtv-dialog-action--destructive').click();
    expect(phone.send).toHaveBeenCalledOnceWith('partyEnd', undefined);
  });

  it('labels TV confirmations with the key on the paired device', () => {
    update({notice:'sound', device:'apk'});
    expect(find('.tv-notice kbd').textContent).toBe('SELECT');
    expect(find('#notice-text').textContent).toContain('On your TV');
    update({device:'desktop'});
    expect(find('.tv-notice kbd').textContent).toBe('ENTER');
    update({notice:'setup'});
    expect(find('.tv-notice kbd')).toBeNull();
    find('.tv-notice button').click();
    view.detectChanges();
    expect(find('.tv-notice')).toBeNull();
  });

  it('keeps the controller inactive across an outage and accepts only Genius links', () => {
    update({lyrics:'https://example.org/', title:'Example Artist'});
    expect(view.componentInstance.lyricsUrl()).toBe('https://genius.com/search?q=Example%20Artist');
    status.set('reconnecting');
    online.set(false);
    view.detectChanges();
    expect(find('.keys').inert).toBeTrue();
    view.componentInstance.send('volumeDown');
    expect(phone.send).not.toHaveBeenCalled();
  });

  it('waits for shutdown before switching to playback on this phone', () => {
    const route = spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
    view.componentInstance.watch();
    expect(phone.send).toHaveBeenCalledWith('watch', undefined);
    expect(route).not.toHaveBeenCalled();
    update({off:true});
    expect(phone.disconnect).toHaveBeenCalledTimes(1);
    expect(route).toHaveBeenCalledOnceWith('/rock', {replaceUrl:true, state:{remoteWatch:true}});
  });
});
