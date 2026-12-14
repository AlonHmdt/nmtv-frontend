import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HelpersService } from '../../services/helpers.service';
import { ShareLinkService, ShareResult } from '../../services/share-link.service';
import { ShareCornerComponent } from './share-corner.component';

describe('ShareCornerComponent', () => {
  let fixture: ComponentFixture<ShareCornerComponent>;
  let share: jasmine.Spy;
  let isTV: boolean;

  function button(): HTMLButtonElement | null {
    return fixture.nativeElement.querySelector('button.share-corner');
  }

  function statusText(): string {
    return fixture.nativeElement.querySelector('[role="status"]')?.textContent.trim() ?? '';
  }

  async function create(shareResult: ShareResult = 'copied'): Promise<void> {
    share = jasmine.createSpy('share').and.resolveTo(shareResult);

    await TestBed.configureTestingModule({
      imports: [ShareCornerComponent],
      providers: [
        provideZonelessChangeDetection(),
        { provide: ShareLinkService, useValue: { share } },
        { provide: HelpersService, useValue: { isTV: () => isTV } }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(ShareCornerComponent);
    await fixture.whenStable();
  }

  beforeEach(() => {
    isTV = false;
  });

  afterEach(() => {
    fixture?.destroy();
  });

  it('shows the share corner', async () => {
    await create();

    expect(button()).not.toBeNull();
    expect(button()?.getAttribute('aria-label')).toBe("Share what's playing");
  });

  it('is hidden on TVs', async () => {
    isTV = true;
    await create();

    expect(button()).toBeNull();
  });

  it('hides the share corner on TV even with an explicit Party clip', async () => {
    isTV = true;
    await create();
    fixture.componentRef.setInput('target', {channel: null, origin: 'https://nmtv.online', video: {id: 'dQw4w9WgXcQ'}});
    await fixture.whenStable();
    expect(button()).toBeNull();
  });

  it('shares what is playing when clicked', async () => {
    await create();

    button()!.click();
    await fixture.whenStable();

    expect(share).toHaveBeenCalledOnceWith('corner', undefined);
  });

  it('confirms when the link was copied', async () => {
    await create('copied');

    await fixture.componentInstance.onClick();
    await fixture.whenStable();

    expect(statusText()).toBe('Link copied');
    expect(fixture.nativeElement.querySelector('app-copy-feedback.shown')).not.toBeNull();
    expect(button()?.getAttribute('title')).toBe('Share this clip');
  });

  it('dismisses the confirmation after two seconds', async () => {
    await create('copied');
    jasmine.clock().install();

    try {
      await fixture.componentInstance.onClick();
      expect(fixture.componentInstance.copied()).toBeTrue();

      jasmine.clock().tick(2000);
      expect(fixture.componentInstance.copied()).toBeFalse();
    } finally {
      jasmine.clock().uninstall();
    }
  });

  it('shows no "copied" confirmation after the native share sheet', async () => {
    await create('shared');

    await fixture.componentInstance.onClick();
    await fixture.whenStable();

    expect(statusText()).toBe('');
  });

  it('shows no confirmation when sharing was cancelled or failed', async () => {
    await create('cancelled');
    await fixture.componentInstance.onClick();
    expect(fixture.componentInstance.copied()).toBeFalse();
  });
});
