import type {
  LayoutOptions,
  PlaceholderOptions,
  StyleRecord,
} from "./types.js";

export interface ResolvedLayoutMetrics {
  resolvedAspectRatio: number | null;
  cssAspectRatio: string | null;
  paddingBottomPercent: number | null;
}

export interface ComputedStyles {
  containerStyle: StyleRecord;
  imageStyle: StyleRecord;
  placeholderStyle: StyleRecord;
}

function isPositiveFinite(value: number | undefined | null): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

export function parseAspectRatio(
  input: number | string | undefined | null
): { ratio: number; css: string } | null {
  if (input === undefined || input === null) {
    return null;
  }
  if (typeof input === "number") {
    if (!Number.isFinite(input) || input <= 0) {
      return null;
    }
    const rounded = Number(input.toFixed(6));
    return { ratio: input, css: String(rounded) };
  }
  const trimmed = input.trim();
  if (!trimmed) {
    return null;
  }
  const separatorMatch = /^(\d+(?:\.\d+)?)\s*[/:\s]\s*(\d+(?:\.\d+)?)$/.exec(trimmed);
  if (separatorMatch) {
    const w = Number(separatorMatch[1]);
    const h = Number(separatorMatch[2]);
    if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
      return { ratio: w / h, css: `${w} / ${h}` };
    }
    return null;
  }
  const numeric = Number(trimmed);
  if (Number.isFinite(numeric) && numeric > 0) {
    return { ratio: numeric, css: String(Number(numeric.toFixed(6))) };
  }
  return null;
}

export function computeLayoutMetrics(
  layout: LayoutOptions,
  lockedIntrinsicRatio: number | null,
  naturalWidth: number | null,
  naturalHeight: number | null
): ResolvedLayoutMetrics {
  const parsed = parseAspectRatio(layout.aspectRatio);
  if (parsed) {
    return {
      resolvedAspectRatio: parsed.ratio,
      cssAspectRatio: parsed.css,
      paddingBottomPercent: Number(((1 / parsed.ratio) * 100).toFixed(4)),
    };
  }

  if (isPositiveFinite(layout.width) && isPositiveFinite(layout.height)) {
    const ratio = layout.width / layout.height;
    return {
      resolvedAspectRatio: ratio,
      cssAspectRatio: `${layout.width} / ${layout.height}`,
      paddingBottomPercent: Number(((layout.height / layout.width) * 100).toFixed(4)),
    };
  }

  if (isPositiveFinite(lockedIntrinsicRatio)) {
    return {
      resolvedAspectRatio: lockedIntrinsicRatio,
      cssAspectRatio: String(Number(lockedIntrinsicRatio.toFixed(6))),
      paddingBottomPercent: Number(((1 / lockedIntrinsicRatio) * 100).toFixed(4)),
    };
  }

  if (isPositiveFinite(naturalWidth) && isPositiveFinite(naturalHeight)) {
    const ratio = naturalWidth / naturalHeight;
    return {
      resolvedAspectRatio: ratio,
      cssAspectRatio: `${naturalWidth} / ${naturalHeight}`,
      paddingBottomPercent: Number(((naturalHeight / naturalWidth) * 100).toFixed(4)),
    };
  }

  return {
    resolvedAspectRatio: null,
    cssAspectRatio: null,
    paddingBottomPercent: null,
  };
}

export function computeStyles(
  layout: LayoutOptions,
  metrics: ResolvedLayoutMetrics,
  placeholder: PlaceholderOptions | undefined,
  isReady: boolean,
  hasActiveSrc: boolean
): ComputedStyles {
  const fit = layout.fit ?? "cover";
  const position = layout.position ?? "center";
  const lockMode = layout.lockMode ?? "aspect-ratio";
  const blurPx = placeholder?.blurPx ?? 18;
  const scale = placeholder?.scale ?? 1.06;
  const transitionMs = placeholder?.transitionMs ?? 280;
  const easing = placeholder?.easing ?? "cubic-bezier(0.22, 1, 0.36, 1)";
  const bgColor = placeholder?.color ?? "transparent";

  const container: Record<string, string | number> = {
    position: "relative",
    overflow: "hidden",
    backgroundColor: bgColor,
    contain: "layout paint",
  };

  if (lockMode === "fixed") {
    if (isPositiveFinite(layout.width)) {
      container.width = `${layout.width}px`;
    }
    if (isPositiveFinite(layout.height)) {
      container.height = `${layout.height}px`;
    }
    if (metrics.cssAspectRatio) {
      container.aspectRatio = metrics.cssAspectRatio;
    }
  } else if (lockMode === "intrinsic") {
    if (isPositiveFinite(layout.width)) {
      container.maxWidth = `${layout.width}px`;
      container.width = "100%";
    }
    if (metrics.cssAspectRatio) {
      container.aspectRatio = metrics.cssAspectRatio;
    }
  } else {
    if (isPositiveFinite(layout.width)) {
      container.width = `${layout.width}px`;
    } else {
      container.width = "100%";
    }
    if (isPositiveFinite(layout.height) && !metrics.cssAspectRatio) {
      container.height = `${layout.height}px`;
    }
    if (metrics.cssAspectRatio) {
      container.aspectRatio = metrics.cssAspectRatio;
    }
  }

  const transitionValue =
    transitionMs > 0
      ? `opacity ${transitionMs}ms ${easing}, filter ${transitionMs}ms ${easing}, transform ${transitionMs}ms ${easing}`
      : "none";

  const image: Record<string, string | number> = {
    display: "block",
    width: "100%",
    height: "100%",
    objectFit: fit,
    objectPosition: position,
    opacity: isReady && hasActiveSrc ? 1 : 0,
    filter: isReady ? "blur(0px)" : `blur(${blurPx}px)`,
    transform: isReady ? "scale(1)" : `scale(${scale})`,
    transition: transitionValue,
  };

  const placeholderVisible = !isReady;
  const placeholderStyle: Record<string, string | number> = {
    position: "absolute",
    inset: "0",
    width: "100%",
    height: "100%",
    objectFit: fit,
    objectPosition: position,
    backgroundColor: bgColor,
    pointerEvents: "none",
    opacity: placeholderVisible ? 1 : 0,
    filter: placeholder?.blurDataUrl ? `blur(${blurPx}px)` : "none",
    transform: placeholder?.blurDataUrl ? `scale(${scale})` : "none",
    transition: transitionMs > 0 ? `opacity ${transitionMs}ms ${easing}` : "none",
  };

  if (placeholder?.blurDataUrl) {
    placeholderStyle.backgroundImage = `url("${placeholder.blurDataUrl}")`;
    placeholderStyle.backgroundSize = fit === "contain" ? "contain" : "cover";
    placeholderStyle.backgroundPosition = position;
    placeholderStyle.backgroundRepeat = "no-repeat";
  }

  return {
    containerStyle: Object.freeze(container),
    imageStyle: Object.freeze(image),
    placeholderStyle: Object.freeze(placeholderStyle),
  };
}
