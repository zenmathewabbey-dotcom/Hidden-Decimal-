export type ScanLookupFailure = {
  status?: number | string;
  message?: string | null;
};

const isProxyNotReady = (failure: ScanLookupFailure) =>
  failure.status === 404 && /run this app to see the results here/i.test(failure.message ?? '');

const isProjectUnavailablePage = (failure: ScanLookupFailure) => {
  if (failure.status !== 404) return false;
  const normalized = (failure.message ?? '').replace(/&#0*39;|&#x0*27;/gi, "'").toLowerCase();
  return normalized.includes("this project isn't available right now");
};

const isPreviewServicePage = (failure: ScanLookupFailure) =>
  isProxyNotReady(failure) || isProjectUnavailablePage(failure);

export function shouldRetryScanLookup(failure: ScanLookupFailure): boolean {
  const { status } = failure;
  if (status == null || status === 'FETCH_ERROR' || status === 'TIMEOUT_ERROR') return true;
  if (typeof status !== 'number' || !Number.isFinite(status)) return false;
  if (status === 408 || status === 425 || status === 429 || status >= 500) return true;
  return isPreviewServicePage(failure);
}

export function isScanTransportFailure(failure: ScanLookupFailure): boolean {
  return failure.status == null || failure.status === 'FETCH_ERROR' || failure.status === 'TIMEOUT_ERROR';
}

export function isScanServiceFailure(failure: ScanLookupFailure): boolean {
  const status = failure.status;
  return isScanTransportFailure(failure)
    || isPreviewServicePage(failure)
    || (typeof status === 'number' && (status === 408 || status === 425 || status === 429 || status >= 500));
}

export function scanLookupRetryDelayMs(failure: ScanLookupFailure, attempt: number): number | null {
  if (!shouldRetryScanLookup(failure)) return null;
  // Transient service failures must not permanently stop a long scan. Back off
  // to a low request rate, then keep checking until the service recovers.
  const delays = isProxyNotReady(failure)
    ? [5_000, 15_000, 30_000, 60_000, 120_000, 300_000]
    : isProjectUnavailablePage(failure)
      ? [5_000, 15_000, 30_000, 60_000, 120_000, 300_000]
      : isScanServiceFailure(failure)
      ? [15_000, 30_000, 60_000, 120_000, 180_000, 300_000]
      : [15_000, 30_000];
  return delays[Math.min(Math.max(0, attempt), delays.length - 1)] ?? null;
}
