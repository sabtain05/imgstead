import { ImageLoadError } from "./errors.js";
import type {
  ImageSourceInput,
  LoadedImageMeta,
  NormalizedImageSource,
} from "./types.js";

export async function resolveSourceInput(
  input: ImageSourceInput,
  sourceIndex: number
): Promise<NormalizedImageSource> {
  let resolved: unknown = input;
  if (typeof input === "function") {
    try {
      resolved = await input();
    } catch (cause) {
      throw new ImageLoadError(
        "RESOLVER_FAILED",
        `Source resolver at index ${sourceIndex} threw an error`,
        {
          src: "",
          sourceIndex,
          attempt: 1,
          retryable: false,
          cause,
        }
      );
    }
  }

  if (typeof resolved === "string") {
    const trimmed = resolved.trim();
    if (!trimmed) {
      throw new ImageLoadError(
        "EMPTY_SOURCE",
        `Image source at index ${sourceIndex} is empty`,
        {
          src: "",
          sourceIndex,
          attempt: 1,
          retryable: false,
        }
      );
    }
    return { src: trimmed };
  }

  if (
    resolved &&
    typeof resolved === "object" &&
    "src" in resolved &&
    typeof (resolved as { src: unknown }).src === "string"
  ) {
    const descriptor = resolved as NormalizedImageSource;
    const trimmed = descriptor.src.trim();
    if (!trimmed) {
      throw new ImageLoadError(
        "EMPTY_SOURCE",
        `Image source descriptor at index ${sourceIndex} has an empty src`,
        {
          src: "",
          sourceIndex,
          attempt: 1,
          retryable: false,
        }
      );
    }
    return {
      ...descriptor,
      src: trimmed,
    };
  }

  throw new ImageLoadError(
    "EMPTY_SOURCE",
    `Image source at index ${sourceIndex} is missing or invalid`,
    {
      src: "",
      sourceIndex,
      attempt: 1,
      retryable: false,
    }
  );
}

export function createBrowserImageLoader(
  decodeBeforeSwap = true
): (
  source: NormalizedImageSource,
  signal: AbortSignal
) => Promise<Omit<LoadedImageMeta, "fromCache">> {
  return (source, signal) => {
    if (signal.aborted) {
      return Promise.reject(
        new ImageLoadError("ABORTED", `Image load aborted for ${source.src}`, {
          src: source.src,
          sourceIndex: 0,
          attempt: 1,
          retryable: false,
        })
      );
    }

    if (typeof Image === "undefined") {
      return Promise.reject(
        new ImageLoadError(
          "UNSUPPORTED_ENVIRONMENT",
          "Global Image constructor is unavailable; supply a custom loader in non-browser environments",
          {
            src: source.src,
            sourceIndex: 0,
            attempt: 1,
            retryable: false,
          }
        )
      );
    }

    return new Promise<Omit<LoadedImageMeta, "fromCache">>((resolve, reject) => {
      const probe = new Image();
      let settled = false;

      const cleanup = (): void => {
        probe.onload = null;
        probe.onerror = null;
        signal.removeEventListener("abort", onAbort);
      };

      const finishReject = (error: ImageLoadError): void => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        probe.src = "";
        reject(error);
      };

      const finishResolve = (): void => {
        if (settled) {
          return;
        }
        const finalize = (): void => {
          if (settled || signal.aborted) {
            return;
          }
          settled = true;
          cleanup();
          const naturalWidth = probe.naturalWidth || source.width || 0;
          const naturalHeight = probe.naturalHeight || source.height || 0;
          const aspectRatio =
            naturalWidth > 0 && naturalHeight > 0
              ? naturalWidth / naturalHeight
              : null;
          resolve({
            src: probe.currentSrc || source.src,
            srcSet: source.srcSet,
            sizes: source.sizes,
            naturalWidth,
            naturalHeight,
            aspectRatio,
          });
        };

        if (decodeBeforeSwap && typeof probe.decode === "function") {
          probe
            .decode()
            .then(finalize)
            .catch(() => {
              if (probe.complete && probe.naturalWidth > 0) {
                finalize();
              } else {
                finishReject(
                  new ImageLoadError(
                    "DECODE_FAILED",
                    `Failed to decode image ${source.src}`,
                    {
                      src: source.src,
                      sourceIndex: 0,
                      attempt: 1,
                      retryable: true,
                    }
                  )
                );
              }
            });
        } else {
          finalize();
        }
      };

      const onAbort = (): void => {
        finishReject(
          new ImageLoadError("ABORTED", `Image load aborted for ${source.src}`, {
            src: source.src,
            sourceIndex: 0,
            attempt: 1,
            retryable: false,
          })
        );
      };

      signal.addEventListener("abort", onAbort, { once: true });

      if (source.crossOrigin !== undefined) {
        probe.crossOrigin = source.crossOrigin;
      }
      if (source.referrerPolicy !== undefined) {
        probe.referrerPolicy = source.referrerPolicy;
      }
      if (source.fetchPriority !== undefined && "fetchPriority" in probe) {
        (probe as HTMLImageElement & { fetchPriority?: string }).fetchPriority =
          source.fetchPriority;
      }
      if (source.sizes !== undefined) {
        probe.sizes = source.sizes;
      }
      if (source.srcSet !== undefined) {
        probe.srcset = source.srcSet;
      }

      probe.onload = finishResolve;
      probe.onerror = () => {
        finishReject(
          new ImageLoadError("LOAD_FAILED", `Failed to load image ${source.src}`, {
            src: source.src,
            sourceIndex: 0,
            attempt: 1,
            retryable: true,
          })
        );
      };

      probe.src = source.src;

      if (probe.complete && probe.naturalWidth > 0) {
        finishResolve();
      }
    });
  };
}
