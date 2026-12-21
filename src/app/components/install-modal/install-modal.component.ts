import { afterNextRender, ChangeDetectionStrategy, Component, computed, ElementRef, inject, Injector, OnDestroy, signal, viewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ModalStateService } from '../../services/modal-state.service';
import { PwaService } from '../../services/pwa.service';
import { HelpersService } from '../../services/helpers.service';
import { canInstallApk, isBackKey } from '../../utils/tv-platform.utils';

type InstallPlatform = 'ios' | 'mac' | 'android' | 'desktop' | 'unavailable';
type ModalView = 'menu' | 'instructions' | 'tv-apk' | 'tv-setup';

declare global {
    interface Window {
        umami?: {
            track: (eventName: string, eventData?: Record<string, any>) => void;
        };
    }
}

@Component({
    selector: 'app-install-modal',
    standalone: true,
    imports: [CommonModule],
    templateUrl: './install-modal.component.html',
    styleUrls: ['./install-modal.component.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush
})
export class InstallModalComponent implements OnDestroy {
    private readonly modalState = inject(ModalStateService);
    private readonly pwaService = inject(PwaService);
    private readonly helpersService = inject(HelpersService);
    private readonly injector = inject(Injector);
    private readonly dialog = viewChild<ElementRef<HTMLElement>>('installDialog');
    private opener?: HTMLElement;

    readonly SHORT_APK_URL = 'nmtv.online/apk';
    readonly ANDROID_TV_APK_URL = `https://${this.SHORT_APK_URL}`;

    readonly isOpen = signal(false);
    readonly platform = signal<InstallPlatform>('unavailable');
    readonly currentView = signal<ModalView>('menu');
    readonly isStandalone = this.pwaService.isStandalone;
    readonly showSupportQr = this.helpersService.isTV();
    readonly heading = computed(() => {
        switch (this.currentView()) {
            case 'menu': return 'Get the app';
            case 'tv-apk': return 'Install on this TV';
            case 'tv-setup': return 'Install on your TV';
            case 'instructions': return this.platform() === 'unavailable' ? 'Keep watching' : 'Installation';
        }
    });

    private track(eventName: string, eventData?: Record<string, any>): void {
        if (typeof window !== 'undefined' && window.umami) {
            window.umami.track(eventName, eventData);
        }
    }

    ngOnDestroy(): void {
        if (this.isOpen()) this.close();
    }

    open(): void {
        if (this.isOpen()) return;
        this.opener = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
        this.isOpen.set(true);
        this.modalState.openModal();
        window.addEventListener('keydown', this.handleKeyDown);

        const tvPlatform = this.helpersService.isTvBrowser() ? this.helpersService.getTvPlatform() : null;
        if (canInstallApk(tvPlatform)) {
            this.track('Install TV APK Instructions', { platform: tvPlatform });
            this.showView('tv-apk');
        } else if (this.isStandalone()) {
            this.selectAndroidTV();
        } else {
            this.showView('menu');
        }
    }

    close(): void {
        if (!this.isOpen()) return;
        this.isOpen.set(false);
        this.currentView.set('menu');
        this.modalState.closeModal();
        window.removeEventListener('keydown', this.handleKeyDown);
        this.opener?.focus({ preventScroll: true });
        this.opener = undefined;
    }

    selectThisDevice(): void {
        if (this.isStandalone()) return;
        if (this.pwaService.installPrompt()) {
            this.track('Install This Device', { platform: 'native' });
            void this.pwaService.promptInstall();
            this.close();
            return;
        }

        const platform = this.getInstallInstructions();
        this.track('Install This Device', { platform: platform === 'unavailable' ? 'unknown' : platform });
        this.platform.set(platform);
        this.showView('instructions');
    }

    selectAndroidTV(): void {
        this.track('Install TV Setup Viewed');
        this.showView('tv-setup');
    }

    trackApkDownload(source: 'tv' | 'manual'): void {
        this.track('Install Android TV APK', { source });
    }

    backToMenu(): void {
        this.showView('menu');
    }

    private getInstallInstructions(): InstallPlatform {
        if (this.helpersService.isTvBrowser()) return 'unavailable';
        if (this.pwaService.isIOS()) return 'ios';
        if (this.pwaService.isAndroid()) return 'android';
        const userAgent = navigator.userAgent;
        if (/(?:Chrome|Chromium|Edg)\//i.test(userAgent) || /Windows.*Firefox\//i.test(userAgent)) return 'desktop';
        if (this.pwaService.isMac() && /Version\/\d+.*Safari\//i.test(userAgent)) return 'mac';
        return 'unavailable';
    }

    private showView(view: ModalView): void {
        this.currentView.set(view);
        afterNextRender(() => {
            this.dialog()?.nativeElement.querySelector<HTMLElement>('[data-install-focus]')?.focus({ preventScroll: true });
        }, { injector: this.injector });
    }

    private handleKeyDown = (event: KeyboardEvent): void => {
        if (isBackKey(event)) {
            event.preventDefault();
            this.close();
            return;
        }

        const isArrow = event.key.startsWith('Arrow');
        if (isArrow) event.stopImmediatePropagation();
        const tvArrow = isArrow && this.helpersService.isTvBrowser();
        if (event.key !== 'Tab' && !tvArrow) return;

        const controls = Array.from(this.dialog()?.nativeElement.querySelectorAll<HTMLElement>('a[href], button:not([disabled])') ?? []);
        if (!controls.length) return;
        const backwards = event.shiftKey || event.key === 'ArrowUp' || event.key === 'ArrowLeft';
        const active = controls.findIndex(control => control === document.activeElement);
        const next = active < 0 ? (backwards ? controls.length - 1 : 0) : active + (backwards ? -1 : 1);
        if (tvArrow || active < 0 || next < 0 || next === controls.length) {
            event.preventDefault();
            controls[(next + controls.length) % controls.length].focus();
        }
    };
}
