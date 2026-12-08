# Changelog

All notable changes to `imgstead` are documented in this file.

The format follows Keep a Changelog and Semantic Versioning.

## [1.0.0] - 2026-12-08

### Added

- Core headless image lifecycle controller (`createImageController`) with `getSnapshot`, `subscribe`, `load`, `retry`, `update`, `abort`, `reset`, and `destroy`.
- Prioritized automatic fallback chain supporting URL strings, responsive `ImageSourceDescriptor` objects, and lazy sync/async resolver functions.
- Off-DOM background image probing with `HTMLImageElement.decode()` verification prior to swapping live `src` attributes.
- Resilient retry engine (`computeRetryDelay`, `defaultShouldRetry`, `abortableDelay`, `waitForOnlineIfOffline`) with exponential backoff, jitter, per-attempt timeouts, and optional reconnect recovery.
- Aspect-Ratio and Cumulative Layout Shift (CLS) lock engine (`parseAspectRatio`, `computeLayoutMetrics`, `computeStyles`) with `aspect-ratio`, `fixed`, and `intrinsic` lock modes plus first-load intrinsic locking.
- Bounded LRU cache (`createImageCache`, `getDefaultImageCache`) with configurable failure TTL, synchronous cache hits, and concurrent in-flight probe deduplication.
- XSS-safe zero-dependency SVG placeholder generators (`createInitialsSvg`, `createColorSvg`, `createShimmerSvg`, `toSvgDataUri`).
- Framework-agnostic DOM adapter (`bindImageElement`) with optional `IntersectionObserver` lazy triggering.
- Application-wide `createImagePool` factory and `preloadImage` helper.
- Dual ESM and CommonJS distribution bundles with TypeScript declarations and full unit test coverage.
