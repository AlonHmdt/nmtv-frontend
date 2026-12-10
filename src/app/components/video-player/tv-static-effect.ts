export type EffectMode = 'oldTV' | 'channelSwitch';

export interface OldTVEffectOptions {
  /**
   * Lighter VCR mode for the Android TV app: fewer frames per second, pre-generated
   * lower-resolution snow and fewer tracking specks, so it doesn't stall video playback.
   * Only the VCR ('oldTV') mode is affected; the channel-switch static stays the same.
   */
  lightVcr?: boolean;
}

function getRandomInt(min: number, max: number): number {
  min = Math.ceil(min);
  max = Math.floor(max);
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

/** How many snow frames the light VCR mode generates up front and then cycles. */
export const NOISE_FRAME_COUNT = 6;

const FULL = { fps: 30, snowScale: 2, specks: 70, maxTail: 50 };
const LIGHT = { fps: 20, snowScale: 4, specks: 35, maxTail: 25 };

export class OldTVEffect {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private animationId: number | null = null;
  private isActive = false;
  private mode: EffectMode = 'oldTV';
  private readonly lightVcr: boolean;

  // Snow drawn fresh every frame (full version) at half resolution
  private snowCanvas: HTMLCanvasElement;
  private snowCtx: CanvasRenderingContext2D;

  // Light VCR snow: a few noise frames generated once per size, then cycled.
  // Fresh noise every frame (≈500k random pixels + a 2MB buffer) stalled the Android TV app.
  private noiseFrames: HTMLCanvasElement[] = [];
  private lastNoiseFrame = -1;

  // Cached static layers (rebuilt only on resize)
  private scanlinesCache: HTMLCanvasElement | null = null;
  private vignetteCache: HTMLCanvasElement | null = null;

  // VCR tracking config (default values from CodePen)
  private vcrConfig = {
    miny: 220,
    miny2: 220,
    maxy: 0
  };

  private lastFrameTime = 0;

  private readonly onResize = () => this.resize();

  constructor(canvas: HTMLCanvasElement, mode: EffectMode = 'oldTV', options: OldTVEffectOptions = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    this.mode = mode;
    this.lightVcr = !!options.lightVcr;

    this.snowCanvas = document.createElement('canvas');
    this.snowCtx = this.snowCanvas.getContext('2d')!;

    this.resize();
    window.addEventListener('resize', this.onResize);
  }

  private resize(): void {
    this.canvas.width = window.innerWidth;
    this.canvas.height = window.innerHeight;
    this.vcrConfig.maxy = this.canvas.height;

    // Full-version snow canvas runs at half resolution
    this.snowCanvas.width = Math.floor(this.canvas.width / FULL.snowScale);
    this.snowCanvas.height = Math.floor(this.canvas.height / FULL.snowScale);

    // Invalidate cached layers so they're rebuilt at the new size
    this.noiseFrames = [];
    this.scanlinesCache = null;
    this.vignetteCache = null;
  }

  setMode(mode: EffectMode): void {
    this.mode = mode;
  }

  /** The light settings apply only to VCR mode in the Android TV app. */
  private get settings() {
    return this.lightVcr && this.mode === 'oldTV' ? LIGHT : FULL;
  }

  start(): void {
    if (this.isActive) return;
    this.isActive = true;
    this.lastFrameTime = 0;
    this.animationId = requestAnimationFrame((t) => this.animate(t));
  }

  stop(): void {
    this.isActive = false;
    if (this.animationId) {
      cancelAnimationFrame(this.animationId);
      this.animationId = null;
    }
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  private animate(timestamp: number): void {
    if (!this.isActive) return;

    if (timestamp - this.lastFrameTime < 1000 / this.settings.fps) {
      this.animationId = requestAnimationFrame((t) => this.animate(t));
      return;
    }
    this.lastFrameTime = timestamp;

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

    this.animationId = requestAnimationFrame((t) => this.animate(t));
  }

  // Build the light VCR snow frames once for the current size
  private buildNoiseFrames(width: number, height: number): void {
    const w = Math.max(1, Math.floor(width / LIGHT.snowScale));
    const h = Math.max(1, Math.floor(height / LIGHT.snowScale));
    this.noiseFrames = [];

    for (let f = 0; f < NOISE_FRAME_COUNT; f++) {
      const frame = document.createElement('canvas');
      frame.width = w;
      frame.height = h;
      const frameCtx = frame.getContext('2d')!;
      const imageData = frameCtx.createImageData(w, h);
      const pixels = new Uint32Array(imageData.data.buffer);
      for (let i = 0; i < pixels.length; i++) {
        pixels[i] = ((255 * Math.random()) | 0) << 24;
      }
      frameCtx.putImageData(imageData, 0, 0);
      this.noiseFrames.push(frame);
    }
  }

  // CRT noise (snow)
  private drawSnow(width: number, height: number): void {
    const source = this.settings === LIGHT ? this.nextNoiseFrame(width, height) : this.freshSnow();

    this.ctx.save();
    this.ctx.globalAlpha = this.mode === 'channelSwitch' ? 0.6 : 0.2;
    this.ctx.imageSmoothingEnabled = false;
    this.ctx.drawImage(source, 0, 0, width, height);
    this.ctx.restore();
  }

  // Full version: brand-new noise every frame
  private freshSnow(): HTMLCanvasElement {
    const w = this.snowCanvas.width;
    const h = this.snowCanvas.height;
    const imageData = this.snowCtx.createImageData(w, h);
    const b = new Uint32Array(imageData.data.buffer);

    for (let i = 0; i < b.length; i++) {
      b[i] = ((255 * Math.random()) | 0) << 24;
    }
    this.snowCtx.putImageData(imageData, 0, 0);
    return this.snowCanvas;
  }

  // Light version: a random pre-built frame, never the same one twice in a row
  private nextNoiseFrame(width: number, height: number): HTMLCanvasElement {
    if (this.noiseFrames.length === 0) {
      this.buildNoiseFrames(width, height);
    }
    let index = Math.floor(Math.random() * (this.noiseFrames.length - 1));
    if (index >= this.lastNoiseFrame) index++;
    this.lastNoiseFrame = index;
    return this.noiseFrames[index];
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
