// Retry policy for Convex -> n8n webhook delivery.

export const MAX_ATTEMPTS = 6;
export const BASE_DELAY_MS = 30_000;

/**
 * Delay before the next try, after `attempt` failed tries (1-based):
 * 30s, 60s, 120s, 240s, 480s, plus up to 20% jitter so a burst of failures
 * does not retry in lockstep.
 */
export function backoffMs(attempt: number, random: () => number = Math.random): number {
  const base = BASE_DELAY_MS * 2 ** Math.max(0, attempt - 1);
  return base + Math.floor(random() * base * 0.2);
}

/**
 * Network errors, timeouts, 408, 429 and 5xx are worth retrying. Other 4xx
 * mean the request itself is wrong (bad signature, wrong URL) and retrying
 * would only repeat the failure, so the event is marked failed straight away
 * for an admin to look at.
 */
export function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}
