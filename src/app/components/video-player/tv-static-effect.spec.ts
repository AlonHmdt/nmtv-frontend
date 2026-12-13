import { OldTVEffect } from './tv-static-effect';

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

  function make(mode: 'oldTV' | 'channelSwitch', tvMode = false, texturedSwitch = false): any {
    const fx: any = new OldTVEffect(document.createElement('canvas'), mode, { tvMode, texturedSwitch });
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

  for (const tvMode of [false, true]) {
    it(`refreshes every channel-switch frame in one buffer (tvMode=${tvMode})`, () => {
      effect = make('channelSwitch', tvMode);
      expect(effect.snowCanvas.width).toBe(Math.floor(effect.canvas.width / (tvMode ? 4 : 2)));
      const random = spyOn(Math, 'random').and.returnValue(0.1);
      // Keep the per-pixel spy small on large displays.
      effect.snowCanvas.width = 8;
      effect.snowCanvas.height = 8;
      frames(100);
      const pixels = effect.snowPixels;
      const first = pixels[0];
      random.and.returnValue(0.9);
      frames(200);
      expect(effect.snowPixels).toBe(pixels);
      expect(pixels[0]).not.toBe(first);
      expect(createImageData).toHaveBeenCalledTimes(1);
    });
  }

  it('reuses sharp TV snow across switches and keeps flips off the overlay layers', () => {
    spyOnProperty(window, 'innerWidth').and.returnValue(1920);
    spyOnProperty(window, 'innerHeight').and.returnValue(1080);
    effect = make('channelSwitch', true, true);
    const draw = spyOn(effect.ctx, 'drawImage').and.callThrough();
    frames(100);
    const texture = effect.switchNoise;
    const scale = spyOn(effect.ctx, 'scale').and.callThrough();
    spyOn(Math, 'random').and.returnValue(0);
    frames(200, 300);
    effect.stop();
    effect.start();
    frames(400);
    const crops = draw.calls.allArgs().filter(args => args[0] === texture);
    expect(crops.length).toBe(4);
    expect(crops[1].slice(3)).toEqual([960, 540, 0, 0, 1920, 1080]);
    expect(crops[1].slice(1, 3)).not.toEqual(crops[2].slice(1, 3));
    expect(scale).toHaveBeenCalledWith(-1, -1);
    expect(effect.ctx.getTransform().isIdentity).toBeTrue();
    expect(createImageData).toHaveBeenCalledTimes(1);
    expect(effect.snowData).toBeUndefined();
  });

  it('keeps the texture opt-in TV only', () => {
    effect = make('channelSwitch', false, true);
    frames(100);
    expect(effect.switchNoise).toBeUndefined();
    expect(effect.snowData).toBeDefined();
  });

  it('draws 30 fresh frames per second even with rounded 60 Hz timestamps', () => {
    effect = make('channelSwitch', true, true);
    const paint = spyOn(effect, 'drawSnow');
    for (let i = 0; i < 60; i++) frames(Math.round(i * 1000 / 60));
    expect(paint).toHaveBeenCalledTimes(30);
  });

  it('caps 4K TV effects at 1080p and rebuilds buffers only when the size changes', () => {
    const width = spyOnProperty(window, 'innerWidth').and.returnValue(3840);
    const height = spyOnProperty(window, 'innerHeight').and.returnValue(2160);
    effect = make('channelSwitch', true, true);
    frames(100);
    expect([effect.canvas.width, effect.canvas.height]).toEqual([1920, 1080]);
    expect(createImageData).toHaveBeenCalledWith(1024, 604);
    window.dispatchEvent(new Event('resize'));
    frames(200);
    expect(createImageData).toHaveBeenCalledTimes(1);
    width.and.returnValue(1280);
    height.and.returnValue(720);
    window.dispatchEvent(new Event('resize'));
    frames(300);
    expect(createImageData).toHaveBeenCalledWith(704, 424);
    expect(createImageData).toHaveBeenCalledTimes(2);
  });

  describe('full version (desktop and mobile)', () => {
    it('keeps fresh VCR snow and reuses the pixel buffer', () => {
      effect = make('oldTV');
      const paint = spyOn(effect.snowCtx, 'putImageData').and.callThrough();
      frames(100, 200, 300);
      expect(createImageData).toHaveBeenCalledTimes(1);
      expect(paint).toHaveBeenCalledTimes(3);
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

  describe('light VCR mode (TV browsers and Android TV)', () => {
    beforeEach(() => {
      effect = new OldTVEffect(canvas, 'oldTV', { tvMode: true, texturedSwitch: true });
      effect.start();
    });

    it('varies the source coordinates without regenerating the texture', () => {
      const draw = spyOn(effect.ctx, 'drawImage').and.callThrough();
      frames(100, 200, 300, 400, 500, 600, 700, 800);
      const crops = draw.calls.allArgs().filter(args => args[0] === effect.vcrNoise);
      expect(crops.length).toBe(8);
      expect(createImageData).toHaveBeenCalledTimes(1);
      for (let i = 1; i < crops.length; i++) {
        expect(crops[i].slice(1, 3)).not.toEqual(crops[i - 1].slice(1, 3));
      }
      expect(crops[0].slice(3, 5)).toEqual([
        Math.floor(effect.canvas.width / 4), Math.floor(effect.canvas.height / 4)
      ]);
    });

    it('switches between textured static and the same VCR texture', () => {
      frames(100);
      const texture = effect.vcrNoise;
      effect.setMode('channelSwitch');
      frames(200, 300);
      expect(effect.switchNoise).toBeDefined();
      effect.setMode('oldTV');
      frames(400);
      expect(effect.vcrNoise).toBe(texture);
      expect(createImageData).toHaveBeenCalledTimes(2);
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
