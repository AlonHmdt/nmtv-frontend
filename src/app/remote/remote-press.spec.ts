import { RemotePress } from './remote-press';

describe('Remote press feedback', () => {
  const press = new RemotePress();
  const original = Object.getOwnPropertyDescriptor(navigator, 'vibrate');
  const setVibration = (value: unknown) =>
    Object.defineProperty(navigator, 'vibrate', { configurable: true, value });

  afterEach(() => {
    if (original) Object.defineProperty(navigator, 'vibrate', original);
    else Reflect.deleteProperty(navigator, 'vibrate');
  });

  function tap(markup: string) {
    const panel = document.createElement('section');
    panel.innerHTML = markup;
    panel.addEventListener('click', event => press.release(event));
    panel.querySelector('span')!.click();
  }

  it('pulses once per enabled key, even on nested icons', () => {
    const vibrate = jasmine.createSpy();
    setVibration(vibrate);
    tap('<button data-rock="down"><span>−</span></button>');
    tap('<button><span>Mute</span></button>');
    tap('<button data-haptic="vote"><span>Vote</span></button>');
    tap('<button data-haptic="power"><span>Power</span></button>');
    tap('<button disabled><span>Unavailable</span></button>');
    tap('<span>Label</span>');
    expect(vibrate.calls.allArgs()).toEqual([[10], [15], [25], [35]]);
  });

  it('keeps the visual feedback when vibration is unavailable or blocked', () => {
    spyOn(window, 'matchMedia').and.returnValue({matches: false} as MediaQueryList);
    const animate = spyOn(Element.prototype, 'animate');
    for (const api of [undefined, () => false, () => { throw new Error('Blocked'); }]) {
      setVibration(api);
      tap('<button><span>Mute</span></button>');
    }
    expect(animate).toHaveBeenCalledTimes(3);
  });
});
