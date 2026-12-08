import type {
  ImageCache,
  ImageCacheEntry,
  ImageCacheOptions,
  ImageErrorCode,
  LoadedImageMeta,
  NormalizedImageSource,
} from "./types.js";

const DEFAULT_MAX_ENTRIES = 500;
const DEFAULT_FAILURE_TTL_MS = 15000;

export function buildSourceCacheKey(source: NormalizedImageSource): string {
  return [
    source.src,
    source.srcSet ?? "",
    source.sizes ?? "",
    source.crossOrigin ?? "",
  ].join("\u0000");
}

export function createImageCache(options: ImageCacheOptions = {}): ImageCache {
  const maxEntries = Math.max(1, options.maxEntries ?? DEFAULT_MAX_ENTRIES);
  const failureTtlMs = Math.max(0, options.failureTtlMs ?? DEFAULT_FAILURE_TTL_MS);
  const entries = new Map<string, ImageCacheEntry>();
  const inFlight = new Map<string, Promise<Omit<LoadedImageMeta, "fromCache">>>();

  function evictIfNeeded(): void {
    while (entries.size > maxEntries) {
      const oldestKey = entries.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      entries.delete(oldestKey);
    }
  }

  return {
    get(key: string): ImageCacheEntry | undefined {
      const entry = entries.get(key);
      if (!entry) {
        return undefined;
      }
      if (
        entry.status === "failed" &&
        failureTtlMs > 0 &&
        Date.now() - entry.timestamp > failureTtlMs
      ) {
        entries.delete(key);
        return undefined;
      }
      entries.delete(key);
      entries.set(key, entry);
      return entry;
    },

    setLoaded(key: string, meta: Omit<LoadedImageMeta, "fromCache">): void {
      entries.delete(key);
      entries.set(key, {
        status: "loaded",
        meta,
        timestamp: Date.now(),
      });
      evictIfNeeded();
    },

    setFailed(key: string, errorCode: ImageErrorCode): void {
      if (failureTtlMs === 0) {
        return;
      }
      entries.delete(key);
      entries.set(key, {
        status: "failed",
        errorCode,
        timestamp: Date.now(),
      });
      evictIfNeeded();
    },

    getInFlight(
      key: string
    ): Promise<Omit<LoadedImageMeta, "fromCache">> | undefined {
      return inFlight.get(key);
    },

    setInFlight(
      key: string,
      promise: Promise<Omit<LoadedImageMeta, "fromCache">>
    ): void {
      inFlight.set(key, promise);
    },

    deleteInFlight(key: string): void {
      inFlight.delete(key);
    },

    delete(key: string): boolean {
      inFlight.delete(key);
      return entries.delete(key);
    },

    clear(): void {
      entries.clear();
      inFlight.clear();
    },

    get size(): number {
      return entries.size;
    },
  };
}

let sharedDefaultCache: ImageCache | null = null;

export function getDefaultImageCache(): ImageCache {
  if (!sharedDefaultCache) {
    sharedDefaultCache = createImageCache();
  }
  return sharedDefaultCache;
}
