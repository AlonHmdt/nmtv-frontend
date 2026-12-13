import { PlaybackWatch } from './playback-watch';

describe('PlaybackWatch', () => {
  const sample = (watch: PlaybackWatch, start: number, stop: number, position = 30) => {
    const actions = [];
    for (let i = start; i <= stop; i += 2) {
      const action = watch.sample(position, i * 1000);
      if (action) actions.push([i, action]);
    }
    return actions;
  };

  it('escalates once per step and ignores repeated frozen samples after a skip', () => {
    expect(sample(new PlaybackWatch(), 0, 90)).toEqual([[12, 'resume'], [24, 'reload'], [50, 'skip']]);
  });

  it('forgives short buffering, progress and time spent suspended or paused', () => {
    const watch = new PlaybackWatch();
    expect(sample(watch, 0, 10)).toEqual([]);
    expect(sample(watch, 12, 22, 32)).toEqual([]);
    expect(sample(watch, 60, 70, 32)).toEqual([]);
    watch.reset();
    expect(sample(watch, 72, 82, 32)).toEqual([]);
  });

  it('does not mistake a transient zero while reloading for progress', () => {
    const watch = new PlaybackWatch();
    sample(watch, 0, 24);
    watch.sample(0, 26000);
    expect(sample(watch, 28, 50)).toEqual([[50, 'skip']]);
  });
});
