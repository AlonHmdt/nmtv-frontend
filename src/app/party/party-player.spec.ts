import { PartyPlayer } from './party-player';

describe('Party host recovery', () => {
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
