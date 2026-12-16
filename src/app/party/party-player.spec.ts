import { PartyPlayer } from './party-player';

describe('Party host recovery', () => {
  it('applies captions to late tracks and new clips without reloading playback', async () => {
    const party = new PartyPlayer(() => {});
    const player = {
      getVideoData: () => ({ video_id: party['id'] }),
      getDuration: () => 180, getCurrentTime: () => 0,
      getOption: jasmine.createSpy(), setOption: jasmine.createSpy(),
      loadModule: jasmine.createSpy(), unloadModule: jasmine.createSpy(),
      playVideo: jasmine.createSpy(), loadVideoById: jasmine.createSpy(), destroy: jasmine.createSpy(),
    };
    const win = window as Window & {YT?: unknown};
    const original = win.YT;
    const Player = jasmine.createSpy().and.returnValue(player);
    jasmine.clock().install();
    try {
      win.YT = {Player};
      const screen = document.createElement('div');
      await party.load(screen, 'first', 1);
      const {events, playerVars} = Player.calls.first().args[1];
      expect(playerVars.cc_load_policy).toBe(0);
      const event = {target: player, data: 1};
      events.onReady(event);
      events.onStateChange(event);
      expect(player.unloadModule).toHaveBeenCalledWith('captions');
      party.setCaptions(true);
      expect(player.loadModule).toHaveBeenCalledWith('captions');
      const track = {languageCode: 'es', is_default: true};
      player.getOption.and.callFake((_: string, key: string) => key === 'tracklist' ? [track] : {});
      events.onApiChange(event);
      expect(player.setOption).toHaveBeenCalledWith('captions', 'track', track);
      expect(player.loadVideoById).not.toHaveBeenCalled();
      // YouTube can report the last selected language even while captions are hidden.
      player.getOption.and.callFake((_: string, key: string) => key === 'tracklist' ? [track] : track);
      await party.load(screen, 'second', 2);
      player.setOption.calls.reset();
      events.onStateChange(event);
      events.onStateChange(event);
      expect(player.setOption).toHaveBeenCalledOnceWith('captions', 'track', track);
      party.setCaptions(false);
      player.setOption.calls.reset();
      jasmine.clock().tick(1100);
      expect(player.setOption).toHaveBeenCalledOnceWith('captions', 'track', {});
    } finally {
      party.dispose();
      if (original === undefined) delete win.YT;
      else win.YT = original;
      jasmine.clock().uninstall();
    }
  });

  it('keeps the same clip and delegates a final skip to the room', () => {
    const report = jasmine.createSpy('report');
    const party = new PartyPlayer(report);
    const player = {
      getVideoData: () => ({ video_id: 'clip' }),
      getPlayerState: () => 3, getCurrentTime: () => 62,
      playVideo: jasmine.createSpy(), loadVideoById: jasmine.createSpy()
    };
    Object.assign(party, { player, play: 4, id: 'clip', started: true, ready: true });
    const clock = spyOn(performance, 'now');
    spyOnProperty(document, 'hidden').and.returnValue(false);
    for (let i = 0; i <= 60; i += 2) {
      clock.and.returnValue(i * 1000);
      party.checkProgress(4, false);
    }
    expect(player.playVideo).toHaveBeenCalledTimes(1);
    expect(player.loadVideoById).toHaveBeenCalledOnceWith('clip', 62);
    expect(report).toHaveBeenCalledOnceWith('skip', 4);
  });
});
