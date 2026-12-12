import { withRequestTimeout } from './request-timeout';

describe('request timeouts in older TV browsers', () => {
  const timeoutDescriptor = Object.getOwnPropertyDescriptor(AbortSignal, 'timeout');

  beforeEach(() => {
    jasmine.clock().install();
    // Emulate a platform with AbortController but no static timeout method.
    Reflect.deleteProperty(AbortSignal, 'timeout');
  });

  afterEach(() => {
    if (timeoutDescriptor) Object.defineProperty(AbortSignal, 'timeout', timeoutDescriptor);
    jasmine.clock().uninstall();
  });

  it('allows a successful response and clears its timer', async () => {
    const signal = await withRequestTimeout(5000, async signal => signal);
    jasmine.clock().tick(5001);
    expect(signal.aborted).toBeFalse();
  });

  it('aborts slow requests with the TimeoutError expected by Party', async () => {
    const result = withRequestTimeout(25000, signal => new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
    }));
    jasmine.clock().tick(25000);
    await expectAsync(result).toBeRejectedWith(jasmine.objectContaining({ name: 'TimeoutError' }));
  });

  it('preserves unrelated errors', async () => {
    const failure = new TypeError('Network error');
    await expectAsync(withRequestTimeout(5000, async () => { throw failure; })).toBeRejectedWith(failure);
  });
});
