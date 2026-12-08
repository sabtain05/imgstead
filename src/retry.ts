import type { ImageLoadErrorLike, RetryContext } from "./types.js";

export interface BackoffConfig {
  retryDelayMs: number;
  maxRetryDelayMs: number;
  backoffFactor: number;
  jitter: number;
}

export function computeRetryDelay(
  attempt: number,
  config: BackoffConfig,
  randomFn: () => number = Math.random
): number {
  const base = Math.max(0, config.retryDelayMs);
  const factor = Math.max(1, config.backoffFactor);
  const maxDelay = Math.max(base, config.maxRetryDelayMs);
  const exponential = Math.min(maxDelay, base * Math.pow(factor, Math.max(0, attempt - 1)));
  const jitterRatio = Math.min(1, Math.max(0, config.jitter));
  if (jitterRatio === 0 || exponential === 0) {
    return Math.round(exponential);
  }
  const spread = exponential * jitterRatio;
  const offset = (randomFn() * 2 - 1) * spread;
  return Math.max(0, Math.round(Math.min(maxDelay, exponential + offset)));
}

export function defaultShouldRetry(
  error: ImageLoadErrorLike,
  context: RetryContext
): boolean {
  if (!error.retryable) {
    return false;
  }
  if (
    error.code === "ABORTED" ||
    error.code === "EMPTY_SOURCE" ||
    error.code === "RESOLVER_FAILED" ||
    error.code === "UNSUPPORTED_ENVIRONMENT"
  ) {
    return false;
  }
  if (context.source.src.startsWith("data:")) {
    return false;
  }
  return context.attempt <= context.maxRetries;
}

export function abortableDelay(
  ms: number,
  signal: AbortSignal
): Promise<boolean> {
  if (signal.aborted) {
    return Promise.resolve(false);
  }
  if (ms <= 0) {
    return Promise.resolve(true);
  }
  return new Promise<boolean>((resolve) => {
    const onAbort = (): void => {
      clearTimeout(timer);
      resolve(false);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve(true);
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export function waitForOnlineIfOffline(signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) {
    return Promise.resolve(false);
  }
  if (
    typeof navigator === "undefined" ||
    navigator.onLine !== false ||
    typeof window === "undefined" ||
    typeof window.addEventListener !== "function"
  ) {
    return Promise.resolve(true);
  }
  return new Promise<boolean>((resolve) => {
    const cleanup = (): void => {
      window.removeEventListener("online", onOnline);
      signal.removeEventListener("abort", onAbort);
    };
    const onOnline = (): void => {
      cleanup();
      resolve(true);
    };
    const onAbort = (): void => {
      cleanup();
      resolve(false);
    };
    window.addEventListener("online", onOnline, { once: true });
    signal.addEventListener("abort", onAbort, { once: true });
  });
}
