import { NOISE_FRAME_COUNT, OldTVEffect } from './tv-static-effect';

/**
 * Covers the VCR / channel-switch static: the full version everywhere, and the
 * light VCR mode used only by the Android TV app so it doesn't stall playback.
 * Frames are driven by calling the effect's frame handler directly with timestamps.
 */
describe('OldTVEffect', () => {
  let canvas: HTMLCanvasElement;
  let effect: any;
  let createImageData: jasmine.Spy;

  /** Runs the frame handler at the given timestamps (ms). */
  function frames(...timestamps: number[]): void {
    for (const t of timestamps) {
      effect.animate(t);
    }
  }

  function make(mode: 'oldTV' | 'channelSwitch', lightVcr = false): any {
    const fx: any = new OldTVEffect(document.createElement('canvas'), mode, { lightVcr });
    fx.start();
    return fx;
  }

  beforeEach(() => {
    canvas = document.createElement('canvas');
    spyOn(window, 'requestAnimationFrame').and.returnValue(1);
    spyOn(window, 'cancelAnimationFrame');
    createImageData = spyOn(CanvasRenderingContext2D.prototype, 'createImageData').and.callThrough();
  });

  afterEach(() => {
    effect?.destroy();
  });

  describe('full version (web, phones, smart-TV browsers, and channel switches everywhere)', () => {
    it('draws brand-new snow on every frame in VCR mode', () => {
      effect = new OldTVEffect(canvas, 'oldTV');
      effect.start();
      frames(100, 200, 300);

      expect(createImageData).toHaveBeenCalledTimes(3);
    });

    it('draws brand-new snow on every frame of a channel switch, even in the Android TV app', () => {
      effect = new OldTVEffect(canvas, 'channelSwitch', { lightVcr: true });
      effect.start();
      frames(100, 200, 300);

      expect(createImageData).toHaveBeenCalledTimes(3);
    });

    it('draws at most 30 frames a second', () => {
      effect = new OldTVEffect(canvas, 'oldTV');
      effect.start();
      const clear = spyOn(effect.ctx, 'clearRect').and.callThrough();

      frames(1000, 1020, 1034, 1050, 1068);

      expect(clear).toHaveBeenCalledTimes(3); // 1000, 1034, 1068 (≥ 33.3ms apart)
    });

    it('draws snow at half the screen resolution', () => {
      effect = new OldTVEffect(canvas, 'oldTV');

      expect(effect.snowCanvas.width).toBe(Math.floor(window.innerWidth / 2));
    });
  });

  describe('light VCR mode (Android TV app)', () => {
    beforeEach(() => {
      effect = new OldTVEffect(canvas, 'oldTV', { lightVcr: true });
      effect.start();
    });

    it('generates its noise frames once, not on every frame', () => {
      frames(100, 200, 300, 400, 500, 600, 700, 800);

      expect(createImageData).toHaveBeenCalledTimes(NOISE_FRAME_COUNT);
    });

    it('never shows the same noise frame twice in a row', () => {
      const drawn: HTMLCanvasElement[] = [];
      spyOn(effect.ctx, 'drawImage').and.callFake((img: HTMLCanvasElement) => drawn.push(img));

      for (let t = 100; t <= 3000; t += 100) frames(t);

      const noise = drawn.filter(img => effect.noiseFrames.includes(img));
      expect(noise.length).toBe(30);
      for (let i = 1; i < noise.length; i++) {
        expect(noise[i]).not.toBe(noise[i - 1]);
      }
    });

    it('rebuilds the noise frames after a resize', () => {
      frames(100);
      window.dispatchEvent(new Event('resize'));
      frames(200);

      expect(createImageData).toHaveBeenCalledTimes(NOISE_FRAME_COUNT * 2);
    });

    it('draws its snow at a quarter of the screen resolution', () => {
      frames(100);

      expect(effect.noiseFrames[0].width).toBe(Math.floor(window.innerWidth / 4));
    });

    it('draws at most 20 frames a second', () => {
      const clear = spyOn(effect.ctx, 'clearRect').and.callThrough();

      frames(1000, 1034, 1050, 1100);

      expect(clear).toHaveBeenCalledTimes(3); // 1000, 1050, 1100
    });

    it('draws fewer VCR tracking specks than the full version', () => {
      spyOn(Math, 'random').and.returnValue(0.99); // longest tails, same choices for both
      const full = make('oldTV');
      const fullRects = spyOn(full.ctx, 'fillRect').and.callThrough();
      full.animate(100);
      full.destroy();

      const lightRects = spyOn(effect.ctx, 'fillRect').and.callThrough();
      frames(100);

      expect(lightRects.calls.count()).toBeLessThan(fullRects.calls.count() / 3);
    });

    it('goes back to the full 30fps static during a channel switch', () => {
      effect.setMode('channelSwitch');
      const clear = spyOn(effect.ctx, 'clearRect').and.callThrough();

      frames(1000, 1034, 1068);

      expect(clear).toHaveBeenCalledTimes(3);
    });
  });

  it('skips the invisible VCR tracking during the channel-switch static', () => {
    effect = new OldTVEffect(canvas, 'channelSwitch');
    effect.start();
    const rects = spyOn(effect.ctx, 'fillRect').and.callThrough();

    frames(100);

    expect(rects).toHaveBeenCalledTimes(1); // only the grey background
  });

  it('stops listening for resizes once destroyed', () => {
    effect = new OldTVEffect(canvas, 'oldTV');
    effect.destroy();
    const resize = spyOn(effect, 'resize');

    window.dispatchEvent(new Event('resize'));

    expect(resize).not.toHaveBeenCalled();
    effect = null;
  });
});
