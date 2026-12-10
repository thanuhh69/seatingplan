interface FailureBucket {
  failures: number;
  lockedUntil: number | null;
}

const MAX_REQUESTS_PER_MINUTE = 20;
const RATE_WINDOW_MS = 60_000;
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 15 * 60_000;

const ipRequests = new Map<string, number[]>();
const failureBuckets = new Map<string, FailureBucket>();

export function checkLookupRateAndLockout(
  ip: string,
  regNo: string,
  now: number = Date.now()
): { allowed: true } | { allowed: false; retryAfterSeconds: number; reason: string } {
  const key = `${ip}|${regNo.toUpperCase()}`;
  const bucket = failureBuckets.get(key);
  if (bucket?.lockedUntil && bucket.lockedUntil > now) {
    const secs = Math.ceil((bucket.lockedUntil - now) / 1000);
    return {
      allowed: false,
      retryAfterSeconds: secs,
      reason: `Too many failed verification attempts. Try again in ${Math.ceil(secs / 60)} minute(s).`
    };
  }

  const timestamps = (ipRequests.get(ip) ?? []).filter((ts) => now - ts < RATE_WINDOW_MS);
  if (timestamps.length >= MAX_REQUESTS_PER_MINUTE) {
    const oldest = timestamps[0];
    const retryAfterSeconds = Math.max(1, Math.ceil((RATE_WINDOW_MS - (now - oldest)) / 1000));
    ipRequests.set(ip, timestamps);
    return {
      allowed: false,
      retryAfterSeconds,
      reason: 'Rate limit exceeded. Please wait a moment before trying again.'
    };
  }

  timestamps.push(now);
  ipRequests.set(ip, timestamps);
  return { allowed: true };
}

export function recordLookupFailure(ip: string, regNo: string, now: number = Date.now()): boolean {
  const key = `${ip}|${regNo.toUpperCase()}`;
  const current = failureBuckets.get(key) ?? { failures: 0, lockedUntil: null };
  current.failures += 1;
  let lockedOut = false;
  if (current.failures >= MAX_FAILED_ATTEMPTS) {
    current.lockedUntil = now + LOCKOUT_DURATION_MS;
    lockedOut = true;
  }
  failureBuckets.set(key, current);
  return lockedOut;
}

export function clearLookupFailures(ip: string, regNo: string): void {
  failureBuckets.delete(`${ip}|${regNo.toUpperCase()}`);
}

export function resetLookupRateLimiter(): void {
  ipRequests.clear();
  failureBuckets.clear();
}
