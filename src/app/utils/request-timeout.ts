/** Keep the timeout active while the response body is being read, too. */
export async function withRequestTimeout<T>(
  ms: number,
  request: (signal: AbortSignal) => Promise<T>
): Promise<T> {
  if (typeof AbortSignal.timeout === 'function') {
    return request(AbortSignal.timeout(ms));
  }

  // Older TV browsers have AbortController but no AbortSignal.timeout or abort reason.
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), ms);
  try {
    return await request(controller.signal);
  } catch (error) {
    if (controller.signal.aborted) {
      throw new DOMException('Request timed out', 'TimeoutError');
    }
    throw error;
  } finally {
    window.clearTimeout(timer);
  }
}
