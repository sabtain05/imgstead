export type ImageStatus =
  | "idle"
  | "loading"
  | "retrying"
  | "loaded"
  | "fallback"
  | "error";

export type ObjectFit = "cover" | "contain" | "fill" | "none" | "scale-down";

export type LayoutLockMode = "aspect-ratio" | "fixed" | "intrinsic";

export type CrossOriginMode = "anonymous" | "use-credentials" | "";

export type FetchPriority = "high" | "low" | "auto";

export type ImageErrorCode =
  | "LOAD_FAILED"
  | "TIMEOUT"
  | "ABORTED"
  | "EMPTY_SOURCE"
  | "RESOLVER_FAILED"
  | "DECODE_FAILED"
  | "ALL_SOURCES_FAILED"
  | "UNSUPPORTED_ENVIRONMENT";

export type StyleRecord = Readonly<Record<string, string | number>>;

export interface ImageSourceDescriptor {
  src: string;
  srcSet?: string;
  sizes?: string;
  crossOrigin?: CrossOriginMode;
  referrerPolicy?: ReferrerPolicy;
  fetchPriority?: FetchPriority;
  width?: number;
  height?: number;
  timeoutMs?: number;
  retries?: number;
}

export type ImageSourceResolver = () =>
  | string
  | ImageSourceDescriptor
  | null
  | undefined
  | Promise<string | ImageSourceDescriptor | null | undefined>;

export type ImageSourceInput =
  | string
  | ImageSourceDescriptor
  | ImageSourceResolver
  | null
  | undefined;

export interface NormalizedImageSource {
  src: string;
  srcSet?: string;
  sizes?: string;
  crossOrigin?: CrossOriginMode;
  referrerPolicy?: ReferrerPolicy;
  fetchPriority?: FetchPriority;
  width?: number;
  height?: number;
  timeoutMs?: number;
  retries?: number;
}

export interface LoadedImageMeta {
  src: string;
  srcSet?: string;
  sizes?: string;
  naturalWidth: number;
  naturalHeight: number;
  aspectRatio: number | null;
  fromCache: boolean;
}

export type ImageLoaderFn = (
  source: NormalizedImageSource,
  signal: AbortSignal
) => Promise<Omit<LoadedImageMeta, "fromCache">>;

export interface RetryContext {
  source: NormalizedImageSource;
  sourceIndex: number;
  attempt: number;
  maxRetries: number;
}

export interface RetryOptions {
  retries?: number;
  retryDelayMs?: number;
  maxRetryDelayMs?: number;
  backoffFactor?: number;
  jitter?: number;
  timeoutMs?: number;
  retryOnReconnect?: boolean;
  shouldRetry?: (error: ImageLoadErrorLike, context: RetryContext) => boolean;
}

export interface PlaceholderOptions {
  color?: string;
  blurDataUrl?: string;
  blurPx?: number;
  scale?: number;
  transitionMs?: number;
  easing?: string;
}

export interface LayoutOptions {
  width?: number;
  height?: number;
  aspectRatio?: number | string;
  fit?: ObjectFit;
  position?: string;
  lockMode?: LayoutLockMode;
  lockOnFirstLoad?: boolean;
}

export interface ImageCacheEntry {
  status: "loaded" | "failed";
  meta?: Omit<LoadedImageMeta, "fromCache">;
  errorCode?: ImageErrorCode;
  timestamp: number;
}

export interface ImageCacheOptions {
  maxEntries?: number;
  failureTtlMs?: number;
}

export interface ImageCache {
  get(key: string): ImageCacheEntry | undefined;
  setLoaded(key: string, meta: Omit<LoadedImageMeta, "fromCache">): void;
  setFailed(key: string, errorCode: ImageErrorCode): void;
  getInFlight(key: string): Promise<Omit<LoadedImageMeta, "fromCache">> | undefined;
  setInFlight(
    key: string,
    promise: Promise<Omit<LoadedImageMeta, "fromCache">>
  ): void;
  deleteInFlight(key: string): void;
  delete(key: string): boolean;
  clear(): void;
  readonly size: number;
}

export interface ImageLoadErrorLike extends Error {
  readonly code: ImageErrorCode;
  readonly src: string;
  readonly sourceIndex: number;
  readonly attempt: number;
  readonly retryable: boolean;
  readonly cause?: unknown;
}

export interface ImgElementProps {
  src: string | undefined;
  srcSet: string | undefined;
  sizes: string | undefined;
  width: number | undefined;
  height: number | undefined;
  decoding: "async" | "sync" | "auto";
  loading: "eager" | "lazy";
  style: StyleRecord;
  "data-imgstead-status": ImageStatus;
}

export interface ImageSnapshot {
  readonly status: ImageStatus;
  readonly activeSrc: string | null;
  readonly activeSrcSet: string | null;
  readonly activeSizes: string | null;
  readonly activeIndex: number;
  readonly attempt: number;
  readonly totalAttempts: number;
  readonly isFallback: boolean;
  readonly isPlaceholderVisible: boolean;
  readonly isLoading: boolean;
  readonly isReady: boolean;
  readonly naturalWidth: number | null;
  readonly naturalHeight: number | null;
  readonly resolvedAspectRatio: number | null;
  readonly cssAspectRatio: string | null;
  readonly paddingBottomPercent: number | null;
  readonly error: ImageLoadErrorLike | null;
  readonly errors: readonly ImageLoadErrorLike[];
  readonly containerStyle: StyleRecord;
  readonly imageStyle: StyleRecord;
  readonly placeholderStyle: StyleRecord;
  readonly imgProps: ImgElementProps;
}

export type ImageSnapshotListener = (snapshot: ImageSnapshot) => void;

export interface ImageControllerCallbacks {
  onStatusChange?: (snapshot: ImageSnapshot) => void;
  onLoad?: (meta: LoadedImageMeta, snapshot: ImageSnapshot) => void;
  onFallback?: (
    fromIndex: number,
    toIndex: number,
    error: ImageLoadErrorLike
  ) => void;
  onRetry?: (
    sourceIndex: number,
    attempt: number,
    delayMs: number,
    error: ImageLoadErrorLike
  ) => void;
  onError?: (
    error: ImageLoadErrorLike,
    errors: readonly ImageLoadErrorLike[]
  ) => void;
}

export interface ImageControllerOptions
  extends RetryOptions,
    LayoutOptions,
    ImageControllerCallbacks {
  sources: readonly ImageSourceInput[];
  placeholder?: PlaceholderOptions;
  autoLoad?: boolean;
  cache?: ImageCache | false;
  loader?: ImageLoaderFn;
  decoding?: "async" | "sync" | "auto";
  loading?: "eager" | "lazy";
  decodeBeforeSwap?: boolean;
}

export interface ImageController {
  getSnapshot(): ImageSnapshot;
  subscribe(listener: ImageSnapshotListener): () => void;
  load(): Promise<ImageSnapshot>;
  retry(): Promise<ImageSnapshot>;
  update(options: Partial<ImageControllerOptions>): Promise<ImageSnapshot>;
  abort(): void;
  reset(): void;
  destroy(): void;
}

export interface InitialsSvgOptions {
  size?: number;
  background?: string;
  color?: string;
  fontFamily?: string;
  fontWeight?: number | string;
  fontSizeRatio?: number;
  radius?: number;
  maxInitials?: number;
}

export interface ShimmerSvgOptions {
  width?: number;
  height?: number;
  baseColor?: string;
  highlightColor?: string;
  durationSec?: number;
}

export interface BindImageOptions {
  container?: HTMLElement | null;
  placeholderElement?: HTMLElement | null;
  lazy?: boolean;
  root?: Element | Document | null;
  rootMargin?: string;
  threshold?: number | number[];
  autoDestroy?: boolean;
}

export interface ImagePoolOptions
  extends Omit<ImageControllerOptions, "sources"> {
  cache?: ImageCache;
  cacheOptions?: ImageCacheOptions;
}

export interface ImagePool {
  readonly cache: ImageCache;
  create(
    sources: readonly ImageSourceInput[],
    overrides?: Partial<Omit<ImageControllerOptions, "sources">>
  ): ImageController;
  preload(
    sources: readonly ImageSourceInput[],
    overrides?: Partial<Omit<ImageControllerOptions, "sources">>
  ): Promise<ImageSnapshot>;
  clearCache(): void;
}
