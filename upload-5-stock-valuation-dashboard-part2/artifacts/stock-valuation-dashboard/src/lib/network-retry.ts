export const TRACKED_NETWORK_RETRY_DELAYS_MS = [1_000, 2_000, 5_000, 10_000, 20_000] as const;

const isTransientHttpStatus = (status: unknown) =>
  typeof status === 'number' && (status === 408 || status === 425 || status === 429 || status >= 500);

export function isReplitPreviewUnavailable(error: unknown): boolean {
  if (!error || typeof error !== 'object' || !('status' in error) || (error as { status?: unknown }).status !== 404) return false;
  const value = error as { message?: unknown; data?: unknown; error?: unknown };
  const data = typeof value.data === 'string' ? value.data
    : value.data && typeof value.data === 'object' ? JSON.stringify(value.data)
      : '';
  const text = `${typeof value.message === 'string' ? value.message : ''} ${data} ${typeof value.error === 'string' ? value.error : ''}`
    .replace(/&#0*39;|&#x0*27;/gi, "'")
    .toLowerCase();
  return text.includes('run this app to see the results here')
    || text.includes("this project isn't available right now");
}

const isTransientConnectionError = (error: unknown) => {
  if (error instanceof TypeError) return true;
  if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) return true;
  if (error && typeof error === 'object' && 'status' in error) {
    return isTransientHttpStatus((error as { status?: unknown }).status) || isReplitPreviewUnavailable(error);
  }
  return false;
};

const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

export async function fetchWithNetworkRetry<T>(
  request: () => Promise<T>,
  delays = TRACKED_NETWORK_RETRY_DELAYS_MS,
  sleep: (ms: number) => Promise<void> = wait,
): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await request();
    } catch (error) {
      if (!isTransientConnectionError(error)) throw error;
      if (attempt >= delays.length) {
        throw new Error(`The service connection failed after ${delays.length + 1} attempts. Refresh prices to try again.`);
      }
      await sleep(delays[attempt]);
    }
  }
}
