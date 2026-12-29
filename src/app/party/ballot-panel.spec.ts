import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { BallotPanel } from './ballot-panel';
import { guestBallot, hostBallot, partyDisplay } from './party-handset';
import { RoomState } from './party-api';

describe('Party ballots', () => {
  const room: RoomState = {
    code:'ABC234', phase:'open', round:4, version:8, play:2, now:{title:'Playing', year:2002},
    options:['Artist — Long song title','Another song'], voteCount:0, vote:null,
    deadline:null, guests:1, members:2, shaken:false, result:null, voteVersion:0,
  };
  let fixture: ComponentFixture<BallotPanel>;
  const find = (selector: string) => fixture.nativeElement.querySelector(selector);
  const display = (patch: Partial<RoomState>) => {
    fixture.componentRef.setInput('ballot',guestBallot({...room,...patch}));
    fixture.detectChanges();
  };
  beforeEach(() => {
    TestBed.configureTestingModule({providers:[provideZonelessChangeDetection()]});
    fixture = TestBed.createComponent(BallotPanel);
  });

  it('offers guest credits only while the current song is displayed', () => {
    const open = jasmine.createSpy('open');
    fixture.componentInstance.openCredits.subscribe(open);
    display({});
    expect(find('.credits-key')).toBeNull();
    fixture.componentRef.setInput('hasCredits', true);
    for (const phase of ['open','paused','linear','locked'] as const) {
      display({phase});
      find('.credits-key').click();
    }
    expect(open).toHaveBeenCalledTimes(4);
    for (const phase of ['loading','lobby','break','stalled'] as const) {
      display({phase});
      expect(find('.credits-key')).toBeNull();
    }
    fixture.componentRef.setInput('host',true);
    display({});
    expect(find('.credits-key')).toBeNull();
  });

  it('preserves text and voting without artwork, waits for confirmation and supports undo', () => {
    const pick = jasmine.createSpy('pick');
    fixture.componentInstance.pick.subscribe(pick);
    display({optionIds:['bad id','']});
    expect(find('.art')).toBeNull();
    expect(find('.artist').textContent).toBe('Artist');
    expect(find('.song').textContent).toBe('Long song title');
    find('.choice').click();
    expect(pick).toHaveBeenCalledOnceWith(0);
    expect(find('.vote-receipt')).toBeNull();
    display({vote:0, voteCount:1});
    find('.vote-receipt button').click();
    expect(pick).toHaveBeenCalledWith(null);
    display({phase:'paused', vote:0});
    expect(find('.choice').disabled).toBeTrue();
    expect(find('.choice').getAttribute('aria-pressed')).toBe('true');
  });

  it('blocks stale, read-only, disconnected and expired ballots', () => {
    display({canVote:false});
    expect(find('.choice').disabled).toBeTrue();
    display({hostDelayed:true});
    expect(find('.choice')).toBeNull();
    display({deadline:Date.now()+45000});
    expect(find('[role=timer]')).toBeNull();
    display({deadline:Date.now()+15000});
    expect(find('[role=timer]')).toBeTruthy();
    display({deadline:Date.now()-100});
    expect(find('.choice').disabled).toBeTrue();
    fixture.componentRef.setInput('waiting',true);
    fixture.detectChanges();
    expect(find('.choice')).toBeNull();
  });

  it('previews the winning song during breaks and falls back to the station logo without a result', () => {
    const result = {title:'Another song',titles:room.options,counts:[0,1],winner:1,tied:false,clip:{title:'Another song'}};
    display({phase:'break', result});
    expect(find('.station .song').textContent).toBe('Another song');
    expect(find('.choice')).toBeNull();
    expect(find('.station-logo')).toBeNull();
    display({phase:'break', result:null});
    expect(find('.station-logo')).toBeTruthy();
    expect(find('.station .song')).toBeNull();
  });

  it('clears last result and time when the paired screen changes clips', () => {
    const result = {title:'Another song',titles:room.options,counts:[0,1],winner:1,tied:false,clip:{title:'Another song'}};
    const locked = partyDisplay({...room,phase:'locked',result});
    expect(hostBallot(locked).result?.winner).toBe(1);
    const next = partyDisplay({...room,phase:'loading',result});
    expect(hostBallot({...locked,...next}).result).toBeNull();
    expect(partyDisplay({...room,deadline:12345.1}).deadline).toBe(12345);
    expect(partyDisplay(null).partyYear).toBeNull();
  });
});
