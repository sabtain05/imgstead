import {
  buildSourceCacheKey,
  createImageCache,
  getDefaultImageCache,
} from "./cache.js";
import { ImageLoadError, isImageLoadError } from "./errors.js";
import { computeLayoutMetrics, computeStyles } from "./layout.js";
import { createBrowserImageLoader, resolveSourceInput } from "./loader.js";
import {
  abortableDelay,
  computeRetryDelay,
  defaultShouldRetry,
  waitForOnlineIfOffline,
} from "./retry.js";
import type {
  ImageCache,
  ImageController,
  ImageControllerOptions,
  ImageLoadErrorLike,
  ImageLoaderFn,
  ImagePool,
  ImagePoolOptions,
  ImageSnapshot,
  ImageSnapshotListener,
  ImageSourceInput,
  ImageStatus,
  LoadedImageMeta,
  NormalizedImageSource,
} from "./types.js";

const DEFAULT_RETRIES = 2;
const DEFAULT_RETRY_DELAY_MS = 300;
const DEFAULT_MAX_RETRY_DELAY_MS = 4000;
const DEFAULT_BACKOFF_FACTOR = 2;
const DEFAULT_JITTER = 0.25;
const DEFAULT_TIMEOUT_MS = 10000;

type InFlightProbe = Promise<Omit<LoadedImageMeta, "fromCache">>;

interface SharedInFlightProbe {
  controller: AbortController;
  promise: InFlightProbe;
  consumers: number;
  settled: boolean;
}

const sharedInFlightProbes = new WeakMap<InFlightProbe, SharedInFlightProbe>();

interface InternalState {
  status: ImageStatus;
  activeSrc: string | null;
  activeSrcSet: string | null;
  activeSizes: string | null;
  activeIndex: number;
  attempt: number;
  totalAttempts: number;
  naturalWidth: number | null;
  naturalHeight: number | null;
  lockedIntrinsicRatio: number | null;
  error: ImageLoadErrorLike | null;
  errors: ImageLoadErrorLike[];
}

function createInitialState(): InternalState {
  return {
    status: "idle",
    activeSrc: null,
    activeSrcSet: null,
    activeSizes: null,
    activeIndex: -1,
    attempt: 0,
    totalAttempts: 0,
    naturalWidth: null,
    naturalHeight: null,
    lockedIntrinsicRatio: null,
    error: null,
    errors: [],
  };
}

function normalizeError(
  raw: unknown,
  src: string,
  sourceIndex: number,
  attempt: number
): ImageLoadError {
  if (isImageLoadError(raw)) {
    return new ImageLoadError(raw.code, raw.message, {
      src: raw.src || src,
      sourceIndex,
      attempt,
      retryable: raw.retryable,
      cause: raw.cause,
    });
  }
  const message =
    raw instanceof Error ? raw.message : `Failed to load image ${src}`;
  return new ImageLoadError("LOAD_FAILED", message, {
    src,
    sourceIndex,
    attempt,
    retryable: true,
    cause: raw,
  });
}

function raceWithTimeout<T>(
  work: (signal: AbortSignal) => Promise<T>,
  parentSignal: AbortSignal,
  timeoutMs: number,
  src: string,
  sourceIndex: number,
  attempt: number
): Promise<T> {
  const attemptController = new AbortController();
  let timedOut = false;

  const onParentAbort = (): void => {
    attemptController.abort();
  };

  if (parentSignal.aborted) {
    attemptController.abort();
  } else {
    parentSignal.addEventListener("abort", onParentAbort, { once: true });
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  if (timeoutMs > 0 && Number.isFinite(timeoutMs)) {
    timer = setTimeout(() => {
      timedOut = true;
      attemptController.abort();
    }, timeoutMs);
  }

  return work(attemptController.signal)
    .catch((err) => {
      if (timedOut) {
        throw new ImageLoadError(
          "TIMEOUT",
          `Image load timed out after ${timeoutMs}ms for ${src}`,
          {
            src,
            sourceIndex,
            attempt,
            retryable: true,
            cause: err,
          }
        );
      }
      if (parentSignal.aborted) {
        throw new ImageLoadError("ABORTED", `Image load aborted for ${src}`, {
          src,
          sourceIndex,
          attempt,
          retryable: false,
          cause: err,
        });
      }
      throw err;
    })
    .finally(() => {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
      parentSignal.removeEventListener("abort", onParentAbort);
    });
}

function waitForSharedProbe(
  shared: SharedInFlightProbe,
  cache: ImageCache,
  cacheKey: string,
  signal: AbortSignal,
  src: string,
  sourceIndex: number,
  attempt: number
): InFlightProbe {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(
        new ImageLoadError("ABORTED", `Image load aborted for ${src}`, {
          src,
          sourceIndex,
          attempt,
          retryable: false,
        })
      );
      return;
    }

    shared.consumers += 1;
    let settled = false;

    const cleanup = (): void => {
      signal.removeEventListener("abort", onAbort);
    };

    const release = (): void => {
      cleanup();
      shared.consumers -= 1;
      if (shared.consumers === 0 && !shared.settled) {
        if (cache.getInFlight(cacheKey) === shared.promise) {
          cache.deleteInFlight(cacheKey);
        }
        shared.controller.abort();
      }
    };

    const finish = (
      result: { meta: Omit<LoadedImageMeta, "fromCache"> } | { error: unknown }
    ): void => {
      if (settled) {
        return;
      }
      settled = true;
      release();
      if ("error" in result) {
        reject(result.error);
      } else {
        resolve(result.meta);
      }
    };

    const onAbort = (): void => {
      finish({
        error: new ImageLoadError("ABORTED", `Image load aborted for ${src}`, {
          src,
          sourceIndex,
          attempt,
          retryable: false,
        }),
      });
    };

    signal.addEventListener("abort", onAbort, { once: true });
    shared.promise.then(
      (meta) => finish({ meta }),
      (error: unknown) => finish({ error })
    );
  });
}

export function createImageController(
  initialOptions: ImageControllerOptions
): ImageController {
  let options: ImageControllerOptions = { ...initialOptions };
  let state: InternalState = createInitialState();
  let epoch = 0;
  let activeAbort: AbortController | null = null;
  let activePromise: Promise<ImageSnapshot> | null = null;
  let destroyed = false;
  const listeners = new Set<ImageSnapshotListener>();

  function resolveCache(): ImageCache | null {
    if (options.cache === false) {
      return null;
    }
    return options.cache ?? getDefaultImageCache();
  }

  function resolveLoader(): ImageLoaderFn {
    return (
      options.loader ??
      createBrowserImageLoader(options.decodeBeforeSwap !== false)
    );
  }

  function buildSnapshot(): ImageSnapshot {
    const isReady = state.status === "loaded" || state.status === "fallback";
    const isLoading = state.status === "loading" || state.status === "retrying";
    const isFallback = state.status === "fallback" && state.activeIndex > 0;

    const metrics = computeLayoutMetrics(
      options,
      state.lockedIntrinsicRatio,
      state.naturalWidth,
      state.naturalHeight
    );

    const styles = computeStyles(
      options,
      metrics,
      options.placeholder,
      isReady,
      state.activeSrc !== null
    );

    const imgProps = Object.freeze({
      src: state.activeSrc ?? undefined,
      srcSet: state.activeSrcSet ?? undefined,
      sizes: state.activeSizes ?? undefined,
      width: options.width,
      height: options.height,
      decoding: options.decoding ?? "async",
      loading: options.loading ?? "eager",
      style: styles.imageStyle,
      "data-imgstead-status": state.status,
    });

    return Object.freeze({
      status: state.status,
      activeSrc: state.activeSrc,
      activeSrcSet: state.activeSrcSet,
      activeSizes: state.activeSizes,
      activeIndex: state.activeIndex,
      attempt: state.attempt,
      totalAttempts: state.totalAttempts,
      isFallback,
      isPlaceholderVisible: !isReady,
      isLoading,
      isReady,
      naturalWidth: state.naturalWidth,
      naturalHeight: state.naturalHeight,
      resolvedAspectRatio: metrics.resolvedAspectRatio,
      cssAspectRatio: metrics.cssAspectRatio,
      paddingBottomPercent: metrics.paddingBottomPercent,
      error: state.error,
      errors: Object.freeze([...state.errors]),
      containerStyle: styles.containerStyle,
      imageStyle: styles.imageStyle,
      placeholderStyle: styles.placeholderStyle,
      imgProps,
    });
  }

  let snapshot: ImageSnapshot = buildSnapshot();

  function emit(): void {
    snapshot = buildSnapshot();
    options.onStatusChange?.(snapshot);
    for (const listener of listeners) {
      listener(snapshot);
    }
  }

  function trySyncCacheHit(): boolean {
    const cache = resolveCache();
    if (!cache || options.sources.length === 0) {
      return false;
    }
    for (let i = 0; i < options.sources.length; i++) {
      const input = options.sources[i];
      if (typeof input === "function" || input === null || input === undefined) {
        return false;
      }
      const normalized: NormalizedImageSource =
        typeof input === "string"
          ? { src: input.trim() }
          : { ...input, src: input.src.trim() };
      if (!normalized.src) {
        continue;
      }
      const key = buildSourceCacheKey(normalized);
      const cached = cache.get(key);
      if (cached && cached.status === "loaded" && cached.meta) {
        const meta = cached.meta;
        state.status = i === 0 ? "loaded" : "fallback";
        state.activeSrc = meta.src;
        state.activeSrcSet = meta.srcSet ?? null;
        state.activeSizes = meta.sizes ?? null;
        state.activeIndex = i;
        state.attempt = 0;
        state.naturalWidth = meta.naturalWidth > 0 ? meta.naturalWidth : null;
        state.naturalHeight = meta.naturalHeight > 0 ? meta.naturalHeight : null;
        if (
          options.lockOnFirstLoad !== false &&
          state.lockedIntrinsicRatio === null &&
          meta.aspectRatio !== null
        ) {
          state.lockedIntrinsicRatio = meta.aspectRatio;
        }
        state.error = null;
        snapshot = buildSnapshot();
        return true;
      }
      if (!cached || cached.status !== "failed") {
        return false;
      }
    }
    return false;
  }

  async function probeSourceWithCache(
    source: NormalizedImageSource,
    signal: AbortSignal,
    timeoutMs: number,
    sourceIndex: number,
    attempt: number,
    bypassFailureCache: boolean
  ): Promise<LoadedImageMeta> {
    const cache = resolveCache();
    const loader = resolveLoader();
    const cacheKey = buildSourceCacheKey(source);

    if (cache) {
      const cached = cache.get(cacheKey);
      if (cached?.status === "loaded" && cached.meta) {
        return {
          ...cached.meta,
          fromCache: true,
        };
      }
      if (!bypassFailureCache && cached?.status === "failed") {
        throw new ImageLoadError(
          cached.errorCode ?? "LOAD_FAILED",
          `Cached failure for ${source.src}`,
          {
            src: source.src,
            sourceIndex,
            attempt,
            retryable: false,
          }
        );
      }
      const existing = cache.getInFlight(cacheKey);
      if (existing) {
        const shared = sharedInFlightProbes.get(existing);
        const meta = shared
          ? await waitForSharedProbe(
              shared,
              cache,
              cacheKey,
              signal,
              source.src,
              sourceIndex,
              attempt
            )
          : await raceWithTimeout(
              () => existing,
              signal,
              timeoutMs,
              source.src,
              sourceIndex,
              attempt
            );
        return {
          ...meta,
          fromCache: false,
        };
      }
    }

    if (cache) {
      const sharedController = new AbortController();
      let shared: SharedInFlightProbe | undefined;
      const promise = raceWithTimeout(
        (attemptSignal) => loader(source, attemptSignal),
        sharedController.signal,
        timeoutMs,
        source.src,
        sourceIndex,
        attempt
      )
        .then((meta) => {
          cache.setLoaded(cacheKey, meta);
          return meta;
        })
        .finally(() => {
          if (!shared) {
            return;
          }
          shared.settled = true;
          if (cache.getInFlight(cacheKey) === promise) {
            cache.deleteInFlight(cacheKey);
          }
        });
      shared = {
        controller: sharedController,
        promise,
        consumers: 0,
        settled: false,
      };
      sharedInFlightProbes.set(promise, shared);
      cache.setInFlight(cacheKey, promise);
      const meta = await waitForSharedProbe(
        shared,
        cache,
        cacheKey,
        signal,
        source.src,
        sourceIndex,
        attempt
      );
      return {
        ...meta,
        fromCache: false,
      };
    }

    const workPromise = raceWithTimeout(
      (attemptSignal) => loader(source, attemptSignal),
      signal,
      timeoutMs,
      source.src,
      sourceIndex,
      attempt
    );

    const meta = await workPromise;
    return {
      ...meta,
      fromCache: false,
    };
  }

  async function runLoadPipeline(bypassFailureCache: boolean): Promise<ImageSnapshot> {
    if (destroyed) {
      return snapshot;
    }

    epoch += 1;
    const currentEpoch = epoch;
    if (activeAbort) {
      activeAbort.abort();
    }
    const abortController = new AbortController();
    activeAbort = abortController;
    const signal = abortController.signal;

    const sources = options.sources;
    const collectedErrors: ImageLoadErrorLike[] = [];

    if (!sources || sources.length === 0) {
      const emptyErr = new ImageLoadError(
        "ALL_SOURCES_FAILED",
        "No image sources were provided",
        {
          src: "",
          sourceIndex: -1,
          attempt: 0,
          retryable: false,
        }
      );
      state.status = "error";
      state.error = emptyErr;
      state.errors = [emptyErr];
      emit();
      options.onError?.(emptyErr, snapshot.errors);
      return snapshot;
    }

    state.status = "loading";
    state.attempt = 0;
    state.error = null;
    state.errors = [];
    emit();

    const defaultRetries = Math.max(0, options.retries ?? DEFAULT_RETRIES);
    const defaultTimeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const backoffConfig = {
      retryDelayMs: options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS,
      maxRetryDelayMs: options.maxRetryDelayMs ?? DEFAULT_MAX_RETRY_DELAY_MS,
      backoffFactor: options.backoffFactor ?? DEFAULT_BACKOFF_FACTOR,
      jitter: options.jitter ?? DEFAULT_JITTER,
    };
    const shouldRetryFn = options.shouldRetry ?? defaultShouldRetry;
    const cache = resolveCache();

    for (let sourceIndex = 0; sourceIndex < sources.length; sourceIndex++) {
      if (destroyed || currentEpoch !== epoch || signal.aborted) {
        return snapshot;
      }

      let normalized: NormalizedImageSource;
      try {
        normalized = await resolveSourceInput(sources[sourceIndex], sourceIndex);
      } catch (err) {
        if (destroyed || currentEpoch !== epoch || signal.aborted) {
          return snapshot;
        }
        const normalizedErr = normalizeError(err, "", sourceIndex, 1);
        collectedErrors.push(normalizedErr);
        if (sourceIndex + 1 < sources.length) {
          options.onFallback?.(sourceIndex, sourceIndex + 1, normalizedErr);
        }
        continue;
      }

      const maxRetries = Math.max(0, normalized.retries ?? defaultRetries);
      const timeoutMs = normalized.timeoutMs ?? defaultTimeoutMs;
      const cacheKey = buildSourceCacheKey(normalized);

      for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
        if (destroyed || currentEpoch !== epoch || signal.aborted) {
          return snapshot;
        }

        state.attempt = attempt;
        state.totalAttempts += 1;

        try {
          const meta = await probeSourceWithCache(
            normalized,
            signal,
            timeoutMs,
            sourceIndex,
            attempt,
            bypassFailureCache || attempt > 1
          );

          if (destroyed || currentEpoch !== epoch || signal.aborted) {
            return snapshot;
          }

          state.status = sourceIndex === 0 ? "loaded" : "fallback";
          state.activeSrc = meta.src;
          state.activeSrcSet = meta.srcSet ?? null;
          state.activeSizes = meta.sizes ?? null;
          state.activeIndex = sourceIndex;
          state.naturalWidth = meta.naturalWidth > 0 ? meta.naturalWidth : null;
          state.naturalHeight = meta.naturalHeight > 0 ? meta.naturalHeight : null;
          if (
            options.lockOnFirstLoad !== false &&
            state.lockedIntrinsicRatio === null &&
            meta.aspectRatio !== null
          ) {
            state.lockedIntrinsicRatio = meta.aspectRatio;
          }
          state.error = null;
          state.errors = collectedErrors;
          emit();
          options.onLoad?.(meta, snapshot);
          return snapshot;
        } catch (err) {
          if (destroyed || currentEpoch !== epoch || signal.aborted) {
            return snapshot;
          }

          const loadErr = normalizeError(err, normalized.src, sourceIndex, attempt);
          collectedErrors.push(loadErr);

          const canRetry =
            attempt <= maxRetries &&
            shouldRetryFn(loadErr, {
              source: normalized,
              sourceIndex,
              attempt,
              maxRetries,
            });

          if (canRetry) {
            const delayMs = computeRetryDelay(attempt, backoffConfig);
            state.status = "retrying";
            state.error = loadErr;
            state.errors = [...collectedErrors];
            emit();
            options.onRetry?.(sourceIndex, attempt, delayMs, loadErr);

            if (options.retryOnReconnect) {
              const online = await waitForOnlineIfOffline(signal);
              if (!online || destroyed || currentEpoch !== epoch) {
                return snapshot;
              }
            }

            const waited = await abortableDelay(delayMs, signal);
            if (!waited || destroyed || currentEpoch !== epoch) {
              return snapshot;
            }
            continue;
          }

          if (cache && loadErr.code !== "ABORTED") {
            cache.setFailed(cacheKey, loadErr.code);
          }

          if (sourceIndex + 1 < sources.length) {
            options.onFallback?.(sourceIndex, sourceIndex + 1, loadErr);
          }
          break;
        }
      }
    }

    if (destroyed || currentEpoch !== epoch || signal.aborted) {
      return snapshot;
    }

    const terminalError = new ImageLoadError(
      "ALL_SOURCES_FAILED",
      `All ${sources.length} image source(s) failed to load`,
      {
        src: collectedErrors[collectedErrors.length - 1]?.src ?? "",
        sourceIndex: sources.length - 1,
        attempt: state.attempt,
        retryable: false,
        cause: collectedErrors[collectedErrors.length - 1],
      }
    );

    state.status = "error";
    state.error = terminalError;
    state.errors = collectedErrors;
    emit();
    options.onError?.(terminalError, snapshot.errors);
    return snapshot;
  }

  const syncHit = trySyncCacheHit();

  if (options.autoLoad && !syncHit) {
    activePromise = runLoadPipeline(false);
  }

  return {
    getSnapshot(): ImageSnapshot {
      return snapshot;
    },

    subscribe(listener: ImageSnapshotListener): () => void {
      if (destroyed) {
        return () => undefined;
      }
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    load(): Promise<ImageSnapshot> {
      if (destroyed) {
        return Promise.resolve(snapshot);
      }
      if (state.status === "loaded" || state.status === "fallback") {
        return Promise.resolve(snapshot);
      }
      if (
        activePromise &&
        (state.status === "loading" || state.status === "retrying")
      ) {
        return activePromise;
      }
      activePromise = runLoadPipeline(false);
      return activePromise;
    },

    retry(): Promise<ImageSnapshot> {
      if (destroyed) {
        return Promise.resolve(snapshot);
      }
      activePromise = runLoadPipeline(true);
      return activePromise;
    },

    update(nextOptions: Partial<ImageControllerOptions>): Promise<ImageSnapshot> {
      if (destroyed) {
        return Promise.resolve(snapshot);
      }
      const sourcesChanged = nextOptions.sources !== undefined;
      options = {
        ...options,
        ...nextOptions,
      };
      if (sourcesChanged) {
        activePromise = runLoadPipeline(false);
        return activePromise;
      }
      emit();
      return Promise.resolve(snapshot);
    },

    abort(): void {
      epoch += 1;
      if (activeAbort) {
        activeAbort.abort();
        activeAbort = null;
      }
      activePromise = null;
      if (state.status === "loading" || state.status === "retrying") {
        state.status = state.activeSrc ? "loaded" : "idle";
        emit();
      }
    },

    reset(): void {
      epoch += 1;
      if (activeAbort) {
        activeAbort.abort();
        activeAbort = null;
      }
      activePromise = null;
      state = createInitialState();
      emit();
    },

    destroy(): void {
      if (destroyed) {
        return;
      }
      destroyed = true;
      epoch += 1;
      if (activeAbort) {
        activeAbort.abort();
        activeAbort = null;
      }
      activePromise = null;
      listeners.clear();
    },
  };
}

export async function preloadImage(
  sources: readonly ImageSourceInput[],
  options: Omit<ImageControllerOptions, "sources" | "autoLoad"> = {}
): Promise<ImageSnapshot> {
  const controller = createImageController({
    ...options,
    sources,
    autoLoad: false,
  });
  try {
    return await controller.load();
  } finally {
    controller.destroy();
  }
}

export function createImagePool(poolOptions: ImagePoolOptions = {}): ImagePool {
  const cache = poolOptions.cache ?? createImageCache(poolOptions.cacheOptions);
  const { cacheOptions: _ignored, ...defaults } = poolOptions;

  return {
    cache,

    create(
      sources: readonly ImageSourceInput[],
      overrides: Partial<Omit<ImageControllerOptions, "sources">> = {}
    ): ImageController {
      return createImageController({
        ...defaults,
        ...overrides,
        cache: overrides.cache !== undefined ? overrides.cache : cache,
        sources,
      });
    },

    preload(
      sources: readonly ImageSourceInput[],
      overrides: Partial<Omit<ImageControllerOptions, "sources">> = {}
    ): Promise<ImageSnapshot> {
      return preloadImage(sources, {
        ...defaults,
        ...overrides,
        cache: overrides.cache !== undefined ? overrides.cache : cache,
      });
    },

    clearCache(): void {
      cache.clear();
    },
  };
}
