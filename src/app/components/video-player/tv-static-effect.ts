export type EffectMode = 'oldTV' | 'channelSwitch';

export interface OldTVEffectOptions {
  /** Applies to both the TV app and built-in TV browsers. */
  tvMode?: boolean;
  /** Opt in on the main player only. Party tuning keeps its existing noise. */
  texturedSwitch?: boolean;
}

function getRandomInt(min: number, max: number): number {
  min = Math.ceil(min);
  max = Math.floor(max);
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

const FULL = { fps: 30, specks: 70, maxTail: 50 };
const TV_VCR = { fps: 20, specks: 35, maxTail: 25 };

export class OldTVEffect {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private animationId: number | null = null;
  private isActive = false;
  private mode: EffectMode = 'oldTV';
  private readonly tvMode: boolean;

  private readonly texturedSwitch: boolean;
  private switchNoise?: HTMLCanvasElement;
  private lastSwitchCrop = -1;

  // Reusable buffer for desktop, mobile and Party tuning.
  private snowCanvas: HTMLCanvasElement;
  private snowCtx: CanvasRenderingContext2D;
  private snowData?: ImageData;
  private snowPixels?: Uint32Array;

  // Continuous TV VCR uses random windows into one larger noise texture.
  private vcrNoise?: HTMLCanvasElement;
  private lastCrop = -1;

  // Cached static layers (rebuilt only on resize)
  private scanlinesCache: HTMLCanvasElement | null = null;
  private vignetteCache: HTMLCanvasElement | null = null;

  // VCR tracking config (default values from CodePen)
  private vcrConfig = {
    miny: 220,
    miny2: 220,
    maxy: 0
  };

  private nextFrameTime = 0;

  private readonly onResize = () => this.resize();

  constructor(canvas: HTMLCanvasElement, mode: EffectMode = 'oldTV', options: OldTVEffectOptions = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    this.mode = mode;
    this.tvMode = !!options.tvMode;
    this.texturedSwitch = this.tvMode && !!options.texturedSwitch;

    this.snowCanvas = document.createElement('canvas');
    this.snowCtx = this.snowCanvas.getContext('2d')!;

    this.resize();
    window.addEventListener('resize', this.onResize);
  }

  private resize(): void {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    // Only the effect is scaled. The iframe and overlays keep the native viewport.
    const scale = this.tvMode ? Math.min(1, 1920 / w, 1080 / h) : 1;
    const width = Math.max(1, Math.floor(w * scale));
    const height = Math.max(1, Math.floor(h * scale));
    if (this.vcrConfig.maxy && this.canvas.width === width && this.canvas.height === height) return;

    this.canvas.width = width;
    this.canvas.height = height;
    this.vcrConfig.maxy = height;
    const divisor = this.tvMode ? 4 : 2;
    this.snowCanvas.width = Math.max(1, Math.floor(width / divisor));
    this.snowCanvas.height = Math.max(1, Math.floor(height / divisor));
    this.snowData = undefined;
    this.snowPixels = undefined;
    this.switchNoise = undefined;
    this.lastSwitchCrop = -1;
    this.vcrNoise = undefined;
    this.lastCrop = -1;
    this.scanlinesCache = null;
    this.vignetteCache = null;
  }

  setMode(mode: EffectMode): void {
    if (this.mode !== mode) this.nextFrameTime = 0;
    this.mode = mode;
  }

  private get settings() {
    return this.tvMode && this.mode === 'oldTV' ? TV_VCR : FULL;
  }

  start(): void {
    if (this.isActive) return;
    this.isActive = true;
    this.nextFrameTime = 0;
    this.animationId = requestAnimationFrame(this.animate);
  }

  stop(): void {
    this.isActive = false;
    if (this.animationId !== null) {
      cancelAnimationFrame(this.animationId);
      this.animationId = null;
    }
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  private readonly animate = (timestamp: number): void => {
    if (!this.isActive) return;
    this.animationId = requestAnimationFrame(this.animate);
    // Carry fractional frame times forward so 60 Hz rounding doesn't drop us to 20 fps.
    if (timestamp + 0.5 < this.nextFrameTime) return;
    const interval = 1000 / this.settings.fps;
    if (!this.nextFrameTime || timestamp - this.nextFrameTime >= interval) {
      this.nextFrameTime = timestamp;
    }
    this.nextFrameTime += interval;

    const { width, height } = this.canvas;

    this.ctx.clearRect(0, 0, width, height);

    if (this.mode === 'channelSwitch') {
      this.ctx.fillStyle = '#474545ff';
      this.ctx.fillRect(0, 0, width, height);
    }

    this.ctx.globalCompositeOperation = 'source-over';

    this.drawSnow(width, height);
    this.drawVCRTracking(width, height);
    this.drawScanlines(width, height);

    if (this.mode === 'channelSwitch') {
      this.drawVignette(width, height);
    }
  };

  private drawSnow(width: number, height: number): void {
    this.ctx.save();
    this.ctx.globalAlpha = this.mode === 'channelSwitch' ? 0.6 : 0.2;
    this.ctx.imageSmoothingEnabled = false;

    if (this.settings === TV_VCR) {
      this.drawVcrNoise(width, height);
    } else if (this.texturedSwitch) {
      this.drawSwitchNoise(width, height);
    } else {
      if (!this.snowData || !this.snowPixels) {
        this.snowData = this.snowCtx.createImageData(this.snowCanvas.width, this.snowCanvas.height);
        this.snowPixels = new Uint32Array(this.snowData.data.buffer);
      }
      this.fillNoise(this.snowPixels);
      this.snowCtx.putImageData(this.snowData, 0, 0);
      this.ctx.drawImage(this.snowCanvas, 0, 0, width, height);
    }
    this.ctx.restore();
  }

  private fillNoise(pixels: Uint32Array): void {
    for (let i = 0; i < pixels.length; i++) {
      pixels[i] = ((255 * Math.random()) | 0) << 24;
    }
  }

  private createNoiseTexture(width: number, height: number): HTMLCanvasElement {
    const texture = document.createElement('canvas');
    texture.width = width;
    texture.height = height;
    const ctx = texture.getContext('2d')!;
    const data = ctx.createImageData(width, height);
    this.fillNoise(new Uint32Array(data.data.buffer));
    ctx.putImageData(data, 0, 0);
    return texture;
  }

  // Restore two-pixel grain without generating half a million random pixels per frame.
  // drawSnow saves/restores the transform so the scanlines and vignette stay stationary.
  private drawSwitchNoise(width: number, height: number): void {
    const w = Math.max(1, Math.floor(width / 2));
    const h = Math.max(1, Math.floor(height / 2));
    const margin = 64;
    this.switchNoise ??= this.createNoiseTexture(w + margin, h + margin);

    const stride = margin + 1;
    let crop = getRandomInt(0, stride * stride - 1);
    if (crop === this.lastSwitchCrop) crop = (crop + 1) % (stride * stride);
    this.lastSwitchCrop = crop;

    const flipX = Math.random() < 0.5;
    const flipY = Math.random() < 0.5;
    this.ctx.translate(flipX ? width : 0, flipY ? height : 0);
    this.ctx.scale(flipX ? -1 : 1, flipY ? -1 : 1);
    this.ctx.drawImage(this.switchNoise, crop % stride, Math.floor(crop / stride), w, h, 0, 0, width, height);
  }

  // 65 x 65 possible crops instead of cycling through a short sequence of frames.
  private drawVcrNoise(width: number, height: number): void {
    const w = this.snowCanvas.width;
    const h = this.snowCanvas.height;
    const margin = 64;
    this.vcrNoise ??= this.createNoiseTexture(w + margin, h + margin);

    const stride = margin + 1;
    let crop = getRandomInt(0, stride * stride - 1);
    if (crop === this.lastCrop) crop = (crop + 1) % (stride * stride);
    this.lastCrop = crop;
    this.ctx.drawImage(this.vcrNoise, crop % stride, Math.floor(crop / stride), w, h, 0, 0, width, height);
  }

  // VCR tracking noise
  private drawVCRTracking(width: number, height: number): void {
    // Invisible during channel switch (alpha 0), so skip the work entirely
    if (this.mode === 'channelSwitch') return;

    const radius = 2;
    let posy1 = this.vcrConfig.miny || 0;
    const posy2 = this.vcrConfig.maxy || height;
    let posy3 = this.vcrConfig.miny2 || 0;
    const num = this.settings.specks;

    this.ctx.save();
    this.ctx.fillStyle = '#fff';
    this.ctx.globalAlpha = 0.4;

    for (let i = 0; i <= num; i++) {
      const x = Math.random() * width;
      const y1 = getRandomInt(posy1 += 3, posy2);
      const y2 = getRandomInt(0, posy3 -= 3);

      this.ctx.fillRect(x, y1, radius, radius);
      this.ctx.fillRect(x, y2, radius, radius);

      this.renderTail(x, y1, radius);
      this.renderTail(x, y2, radius);
    }
    this.ctx.restore();
  }

  private renderTail(x: number, y: number, radius: number): void {
    const n = getRandomInt(1, this.settings.maxTail);
    const dir = Math.random() < 0.5 ? 1 : -1;
    let rd = radius;

    for (let i = 0; i < n; i++) {
      const r = getRandomInt((rd -= 0.01), radius);
      const dx = getRandomInt(1, 4) * dir;
      radius -= 0.1;
      this.ctx.fillRect((x += dx), y, r, r);
    }
  }

  // Horizontal scanlines — drawn once to an offscreen canvas, reused every frame
  private drawScanlines(width: number, height: number): void {
    if (!this.scanlinesCache) {
      this.scanlinesCache = document.createElement('canvas');
      this.scanlinesCache.width = width;
      this.scanlinesCache.height = height;
      const cacheCtx = this.scanlinesCache.getContext('2d')!;
      cacheCtx.fillStyle = 'rgba(0, 0, 0, 0.1)';
      for (let y = 0; y < height; y += 4) {
        cacheCtx.fillRect(0, y, width, 2);
      }
    }
    this.ctx.drawImage(this.scanlinesCache, 0, 0);
  }

  // Vignette — drawn once to an offscreen canvas, reused every frame
  private drawVignette(width: number, height: number): void {
    if (!this.vignetteCache) {
      this.vignetteCache = document.createElement('canvas');
      this.vignetteCache.width = width;
      this.vignetteCache.height = height;
      const cacheCtx = this.vignetteCache.getContext('2d')!;
      const centerX = width / 2;
      const centerY = height / 2;
      const radius = Math.sqrt(centerX * centerX + centerY * centerY);
      const gradient = cacheCtx.createRadialGradient(
        centerX, centerY, radius * 0.2,
        centerX, centerY, radius * 1.3
      );
      gradient.addColorStop(0, 'rgba(0, 0, 0, 0)');
      gradient.addColorStop(0.5, 'rgba(0, 0, 0, 0.15)');
      gradient.addColorStop(0.8, 'rgba(0, 0, 0, 0.5)');
      gradient.addColorStop(1, 'rgba(0, 0, 0, 0.9)');
      cacheCtx.fillStyle = gradient;
      cacheCtx.fillRect(0, 0, width, height);
    }
    this.ctx.drawImage(this.vignetteCache, 0, 0);
  }

  destroy(): void {
    this.stop();
    window.removeEventListener('resize', this.onResize);
  }
}
