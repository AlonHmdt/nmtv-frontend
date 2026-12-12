import { Injectable } from '@angular/core';
import { TvPlatform, detectTvPlatform } from '../utils/tv-platform.utils';

@Injectable({
    providedIn: 'root'
})
export class HelpersService {
    private staticAudio: HTMLAudioElement | null = null;

    constructor() { }

    isIOSDevice(): boolean {
        if (typeof navigator === 'undefined' || typeof window === 'undefined') {
            return false;
        }
        return /iPad|iPhone|iPod/.test(navigator.userAgent) && !(window as any).MSStream;
    }

    isAndroidApp(): boolean {
        return typeof navigator !== 'undefined' && /\bNMTV_Android(?:TV|Remote|Touch)\b/i.test(navigator.userAgent);
    }

    isAndroidTV(): boolean {
        if (typeof navigator === 'undefined') return false;

        const ua = navigator.userAgent;
        if (/\bNMTV_AndroidRemote\b/i.test(ua)) return true;

        // Older APKs used the same marker on every device.
        return /\bNMTV_AndroidTV\b/i.test(ua) &&
            (this.getTvPlatform() !== null || !navigator.maxTouchPoints);
    }

    /** The smart-TV platform of the current browser, or null when it isn't a TV. */
    getTvPlatform(): TvPlatform | null {
        if (typeof navigator === 'undefined') {
            return null;
        }
        return detectTvPlatform(navigator.userAgent);
    }

    /** A smart TV's built-in browser (Samsung, LG, Fire TV...), not our Android TV app. */
    isTvBrowser(): boolean {
        return !this.isAndroidApp() && this.getTvPlatform() !== null;
    }

    /** Any TV: our Android TV app or a smart TV's browser. Use for remote-control UI. */
    isTV(): boolean {
        return this.isAndroidTV() || this.isTvBrowser();
    }

    isDesktopDevice(): boolean {
        if (typeof window === 'undefined') {
            return false;
        }
        // Desktop devices have precise pointers (mouse/trackpad)
        return window.matchMedia('(pointer: fine)').matches;
    }

    isMobileDevice(): boolean {
        if (typeof window === 'undefined') {
            return false;
        }
        // Mobile devices have coarse pointers (touch)
        return window.matchMedia('(pointer: coarse)').matches;
    }

    // Remote-control UI (start screen hints) is for our app only. TV browsers keep the
    // desktop/mobile UI: they drive the page with an on-screen cursor, not a D-pad.
    getDeviceType(): 'androidtv' | 'desktop' | 'mobile' {
        if (this.isAndroidTV()) {
            return 'androidtv';
        }
        if (this.isDesktopDevice()) {
            return 'desktop';
        }
        return 'mobile';
    }

    isMobileResolution(): boolean {
        return window.innerWidth < 1024;
    }

    playStaticSound(): void {
        // Stop and reset any currently playing static sound
        if (this.staticAudio) {
            this.staticAudio.pause();
            this.staticAudio.currentTime = 0;
        }

        // Create new audio element
        this.staticAudio = new Audio('/sfx/tv-static-noise.mp3');
        this.staticAudio.volume = 0.2; // Set volume to 30% to avoid being too loud

        // Play the sound
        this.staticAudio.play().catch(error => {
            // Silent error
        });
    }

    stopStaticSound(): void {
        if (this.staticAudio) {
            this.staticAudio.pause();
            this.staticAudio.currentTime = 0;
            this.staticAudio = null;
        }
    }
}
