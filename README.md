# imgstead

A tiny, zero-dependency, framework-agnostic, headless image lifecycle and fallback controller that guarantees zero broken image icons and zero Cumulative Layout Shift (CLS).

## Why imgstead

Every modern web application renders user avatars, product thumbnails, and editorial hero images. When an image URL returns 404, stalls on flaky mobile data, or arrives with unexpected dimensions, standard `<img>` tags flash broken image icons or trigger violent layout jumps.

`imgstead` moves image probing, decoding, retries, fallback orchestration, and aspect-ratio geometry locking into a single deterministic state machine:

- **Automatic Fallback Chains**: Pass a prioritized list of URLs, responsive descriptors, or lazy resolver functions (such as `[highResUrl, lowResCacheUrl, () => createInitialsSvg("Sabtain Ali")]`). Candidates are silently probed and decoded off-DOM before the live `<img>` element is ever updated.
- **Smart Blur-Up & Retry Logic**: Retries transient failures with configurable exponential backoff, jitter, per-attempt timeouts, and optional offline-to-online reconnection waiting while holding a smooth CSS blur-up or dominant color placeholder.
- **Aspect-Ratio & CLS Lock**: Computes and enforces exact `aspect-ratio`, `contain: layout paint`, `object-fit`, and legacy padding metrics before the first byte downloads, with optional first-load intrinsic locking so fallback swaps never shift surrounding content.
- **In-Flight Deduplication & Bounded LRU Cache**: Coalesces concurrent requests for the same URL into a single probe, serves instant synchronous cache hits for already-decoded assets, and expires cached failures on a configurable TTL.
- **XSS-Safe SVG Placeholder Generators**: Built-in `createInitialsSvg`, `createColorSvg`, and `createShimmerSvg` utilities produce lightweight UTF-8 SVG data URIs with zero external dependencies.
- **Framework-Agnostic & SSR-Safe**: Works natively with React (`useSyncExternalStore`), Vue, Svelte, Solid, and vanilla DOM (`bindImageElement` with optional `IntersectionObserver` lazy loading).

## Installation

```bash
npm install imgstead
```

## Quick Start

### Headless Controller

```ts
import { createImageController, createInitialsSvg } from "imgstead";

const controller = createImageController({
  sources: [
    "https://cdn.example.com/avatars/user-42@2x.avif",
    "https://cdn.example.com/avatars/user-42-cache.jpg",
    () => createInitialsSvg("Sabtain Ali", { size: 128, radius: 64 }),
  ],
  aspectRatio: "1/1",
  width: 64,
  placeholder: {
    color: "#0f172a",
    blurPx: 18,
    transitionMs: 280,
  },
  retries: 2,
  retryDelayMs: 300,
  timeoutMs: 8000,
});

const unsubscribe = controller.subscribe((snapshot) => {
  console.log(snapshot.status, snapshot.activeSrc, snapshot.containerStyle);
});

await controller.load();
unsubscribe();
controller.destroy();
```

### React (`useSyncExternalStore`)

```tsx
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { createImageController, createInitialsSvg } from "imgstead";

export function Avatar({ url, name }: { url: string; name: string }) {
  const controller = useMemo(
    () =>
      createImageController({
        sources: [url, () => createInitialsSvg(name, { size: 128 })],
        aspectRatio: "1/1",
        width: 48,
        placeholder: { color: "#1e293b", blurPx: 16 },
        autoLoad: false,
      }),
    [url, name]
  );

  const snap = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot
  );

  useEffect(() => {
    void controller.load();
    return () => controller.destroy();
  }, [controller]);

  return (
    <div style={snap.containerStyle}>
      <div style={snap.placeholderStyle} aria-hidden={!snap.isPlaceholderVisible} />
      <img alt={name} {...snap.imgProps} />
    </div>
  );
}
```

### Vanilla DOM with Lazy Loading

```ts
import { bindImageElement, createImageController } from "imgstead";

const controller = createImageController({
  sources: [
    {
      src: "https://cdn.example.com/hero-1600.webp",
      srcSet: "https://cdn.example.com/hero-800.webp 800w, https://cdn.example.com/hero-1600.webp 1600w",
      sizes: "(max-width: 768px) 100vw, 800px",
    },
    "https://cdn.example.com/hero-fallback.jpg",
  ],
  aspectRatio: "16/9",
  placeholder: {
    color: "#111827",
    blurDataUrl: "data:image/jpeg;base64,...",
  },
});

const unbind = bindImageElement(controller, imgElement, {
  container: containerElement,
  placeholderElement,
  lazy: true,
  rootMargin: "200px",
  autoDestroy: true,
});
```

### Shared App Pool & Preloading

```ts
import { createImagePool } from "imgstead";

const mediaPool = createImagePool({
  retries: 2,
  timeoutMs: 6000,
  retryOnReconnect: true,
  cacheOptions: { maxEntries: 500, failureTtlMs: 15000 },
});

await mediaPool.preload([
  "https://cdn.example.com/product-1.avif",
  "https://cdn.example.com/product-1.jpg",
]);

const cardController = mediaPool.create([
  "https://cdn.example.com/product-1.avif",
  "https://cdn.example.com/product-1.jpg",
]);
```

## API Reference

| Export | Description |
| --- | --- |
| `createImageController(options)` | Creates a headless lifecycle controller with `getSnapshot`, `subscribe`, `load`, `retry`, `update`, `abort`, `reset`, and `destroy`. |
| `createImagePool(options)` | Creates an isolated shared cache and default-options factory with `create`, `preload`, and `clearCache`. |
| `preloadImage(sources, options)` | Runs a one-shot background probe and resolves to the final `ImageSnapshot`. |
| `bindImageElement(controller, img, options)` | Binds a controller snapshot to DOM elements with optional `IntersectionObserver` lazy loading and returns an `unbind` cleanup function. |
| `createImageCache(options)` | Creates a standalone bounded LRU cache with failure TTL and in-flight request deduplication. |
| `createInitialsSvg(name, options)` | Generates an XSS-safe, deterministically colored initials SVG data URI. |
| `createColorSvg(color, width, height)` | Generates a minimal aspect-ratio-preserving solid color SVG data URI. |
| `createShimmerSvg(options)` | Generates a lightweight animated SVG gradient placeholder data URI. |
| `parseAspectRatio(input)` | Parses numeric or string aspect ratios (`16/9`, `4:3`, `1.5`) into normalized numeric and CSS values. |
| `computeRetryDelay(attempt, config)` | Calculates bounded exponential backoff delay with configurable jitter. |
| `ImageLoadError` / `isImageLoadError` | Typed error class carrying `code`, `src`, `sourceIndex`, `attempt`, `retryable`, and `cause`. |

## Snapshot Contract

`controller.getSnapshot()` returns an immutable frozen `ImageSnapshot`:

- `status`: `"idle" | "loading" | "retrying" | "loaded" | "fallback" | "error"`
- `activeSrc`, `activeSrcSet`, `activeSizes`, `activeIndex`: Populated only after a candidate image loads and decodes cleanly.
- `isReady`, `isLoading`, `isFallback`, `isPlaceholderVisible`: Derived UI flags.
- `naturalWidth`, `naturalHeight`, `resolvedAspectRatio`, `cssAspectRatio`, `paddingBottomPercent`: Geometry metadata.
- `containerStyle`, `imageStyle`, `placeholderStyle`, `imgProps`: Ready-to-apply CSS and `<img>` attributes engineered for zero CLS.
- `error`, `errors`: Terminal error and full diagnostic trail across attempts and fallbacks.

## Bundle & Quality Metrics

- **Runtime dependencies**: `0`
- **Module formats**: Dual ESM (`dist/index.mjs`, `9.11 KB` gzipped unminified) and CJS (`dist/index.cjs`, `9.13 KB` gzipped unminified) with full TypeScript declarations (`dist/index.d.ts`, `dist/index.d.mts`, `dist/index.d.cts`)
- **Tree-shaking**: `"sideEffects": false`
- **Node.js requirement**: `>= 18.0.0`

## License

MIT

---

<strong>A Sabtain Ali Production</strong>
