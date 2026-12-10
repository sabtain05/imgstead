import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import {
  ImageLoadError,
  isImageLoadError,
  createImageCache,
  computeRetryDelay,
  parseAspectRatio,
  createInitialsSvg,
  createColorSvg,
  createShimmerSvg,
  createImageController,
  createImagePool,
  preloadImage,
  bindImageElement,
  createBrowserImageLoader,
} from "../dist/index.mjs";

const require = createRequire(import.meta.url);
const cjsExports = require("../dist/index.cjs");

function createMockLoader(handlers) {
  const calls = [];
  const loader = async (source, signal) => {
    calls.push(source.src);
    if (signal.aborted) {
      throw new ImageLoadError("ABORTED", "aborted", {
        src: source.src,
        sourceIndex: 0,
        attempt: 1,
        retryable: false,
      });
    }
    const handler = handlers[source.src];
    if (!handler) {
      throw new Error(`Unexpected src: ${source.src}`);
    }
    return handler(source, signal);
  };
  return { loader, calls };
}

test("loads primary source cleanly with zero broken src during pending state", async () => {
  const seenStatuses = [];
  const seenSrcs = [];

  const { loader } = createMockLoader({
    "https://cdn.example.com/hero.avif": async (source) => ({
      src: source.src,
      naturalWidth: 1600,
      naturalHeight: 900,
      aspectRatio: 1600 / 900,
    }),
  });

  const controller = createImageController({
    sources: ["https://cdn.example.com/hero.avif"],
    width: 800,
    height: 450,
    placeholder: { color: "#0f172a", blurPx: 20 },
    cache: false,
    loader,
  });

  assert.equal(controller.getSnapshot().status, "idle");
  assert.equal(controller.getSnapshot().activeSrc, null);
  assert.equal(controller.getSnapshot().imgProps.src, undefined);
  assert.equal(controller.getSnapshot().isPlaceholderVisible, true);

  controller.subscribe((snap) => {
    seenStatuses.push(snap.status);
    seenSrcs.push(snap.activeSrc);
  });

  const finalSnap = await controller.load();

  assert.deepEqual(seenStatuses, ["loading", "loaded"]);
  assert.deepEqual(seenSrcs, [null, "https://cdn.example.com/hero.avif"]);
  assert.equal(finalSnap.status, "loaded");
  assert.equal(finalSnap.isReady, true);
  assert.equal(finalSnap.isFallback, false);
  assert.equal(finalSnap.isPlaceholderVisible, false);
  assert.equal(finalSnap.activeIndex, 0);
  assert.equal(finalSnap.naturalWidth, 1600);
  assert.equal(finalSnap.naturalHeight, 900);
  assert.equal(finalSnap.imageStyle.opacity, 1);
  assert.equal(finalSnap.imageStyle.filter, "blur(0px)");
  assert.equal(finalSnap.placeholderStyle.opacity, 0);

  controller.destroy();
});

test("walks fallback chain and invokes lazy SVG resolver only when earlier sources fail", async () => {
  let resolverCalls = 0;
  const fallbackEvents = [];
  const generatedSvg = createInitialsSvg("Sabtain Ali", { size: 128 });

  const { loader, calls } = createMockLoader({
    "https://cdn.example.com/404.jpg": async () => {
      throw new Error("404 Not Found");
    },
    "https://cdn.example.com/cache-miss.jpg": async () => {
      throw new Error("503 Unavailable");
    },
    [generatedSvg]: async (source) => ({
      src: source.src,
      naturalWidth: 128,
      naturalHeight: 128,
      aspectRatio: 1,
    }),
  });

  const controller = createImageController({
    sources: [
      "https://cdn.example.com/404.jpg",
      "https://cdn.example.com/cache-miss.jpg",
      () => {
        resolverCalls += 1;
        return generatedSvg;
      },
    ],
    retries: 0,
    cache: false,
    loader,
    onFallback: (fromIndex, toIndex, err) => {
      fallbackEvents.push({ fromIndex, toIndex, code: err.code });
    },
  });

  const snap = await controller.load();

  assert.equal(snap.status, "fallback");
  assert.equal(snap.isFallback, true);
  assert.equal(snap.isReady, true);
  assert.equal(snap.activeIndex, 2);
  assert.equal(snap.activeSrc, generatedSvg);
  assert.equal(resolverCalls, 1);
  assert.equal(fallbackEvents.length, 2);
  assert.deepEqual(fallbackEvents, [
    { fromIndex: 0, toIndex: 1, code: "LOAD_FAILED" },
    { fromIndex: 1, toIndex: 2, code: "LOAD_FAILED" },
  ]);
  assert.equal(calls.length, 3);

  controller.destroy();
});

test("does not evaluate lazy fallback resolver when primary source succeeds", async () => {
  let resolverCalls = 0;

  const { loader } = createMockLoader({
    "https://cdn.example.com/ok.webp": async (source) => ({
      src: source.src,
      naturalWidth: 640,
      naturalHeight: 480,
      aspectRatio: 640 / 480,
    }),
  });

  const snap = await preloadImage(
    [
      "https://cdn.example.com/ok.webp",
      () => {
        resolverCalls += 1;
        return createColorSvg("#000000");
      },
    ],
    { cache: false, loader }
  );

  assert.equal(snap.status, "loaded");
  assert.equal(resolverCalls, 0);
});

test("retries transient failures with backoff and recovers without falling back", async () => {
  let attempts = 0;
  const retryLog = [];

  const { loader } = createMockLoader({
    "https://cdn.example.com/flaky.jpg": async (source) => {
      attempts += 1;
      if (attempts < 3) {
        throw new Error("Network reset");
      }
      return {
        src: source.src,
        naturalWidth: 1000,
        naturalHeight: 500,
        aspectRatio: 2,
      };
    },
  });

  const controller = createImageController({
    sources: [
      "https://cdn.example.com/flaky.jpg",
      "https://cdn.example.com/fallback.jpg",
    ],
    retries: 2,
    retryDelayMs: 5,
    maxRetryDelayMs: 20,
    jitter: 0,
    cache: false,
    loader,
    onRetry: (sourceIndex, attempt, delayMs) => {
      retryLog.push({ sourceIndex, attempt, delayMs });
    },
  });

  const snap = await controller.load();

  assert.equal(snap.status, "loaded");
  assert.equal(snap.activeIndex, 0);
  assert.equal(attempts, 3);
  assert.deepEqual(retryLog, [
    { sourceIndex: 0, attempt: 1, delayMs: 5 },
    { sourceIndex: 0, attempt: 2, delayMs: 10 },
  ]);

  controller.destroy();
});

test("enforces per-attempt timeout and falls back cleanly", async () => {
  const { loader } = createMockLoader({
    "https://cdn.example.com/slow.jpg": (_source, signal) =>
      new Promise((_resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("too late")), 5000);
        signal.addEventListener("abort", () => {
          clearTimeout(timer);
          reject(new Error("aborted"));
        });
      }),
    "https://cdn.example.com/fast.jpg": async (source) => ({
      src: source.src,
      naturalWidth: 400,
      naturalHeight: 400,
      aspectRatio: 1,
    }),
  });

  const snap = await preloadImage(
    ["https://cdn.example.com/slow.jpg", "https://cdn.example.com/fast.jpg"],
    {
      retries: 0,
      timeoutMs: 25,
      cache: false,
      loader,
    }
  );

  assert.equal(snap.status, "fallback");
  assert.equal(snap.activeSrc, "https://cdn.example.com/fast.jpg");
  assert.equal(snap.errors.length, 1);
  assert.equal(snap.errors[0].code, "TIMEOUT");
});

test("emits ALL_SOURCES_FAILED terminal error when every source fails", async () => {
  let errorCallbackCount = 0;

  const { loader } = createMockLoader({
    "https://cdn.example.com/a.jpg": async () => {
      throw new Error("A failed");
    },
    "https://cdn.example.com/b.jpg": async () => {
      throw new Error("B failed");
    },
  });

  const controller = createImageController({
    sources: ["https://cdn.example.com/a.jpg", "https://cdn.example.com/b.jpg"],
    retries: 0,
    cache: false,
    loader,
    onError: (err, allErrors) => {
      errorCallbackCount += 1;
      assert.equal(isImageLoadError(err), true);
      assert.equal(err.code, "ALL_SOURCES_FAILED");
      assert.equal(allErrors.length, 2);
    },
  });

  const snap = await controller.load();

  assert.equal(snap.status, "error");
  assert.equal(snap.activeSrc, null);
  assert.equal(snap.isReady, false);
  assert.equal(snap.error?.code, "ALL_SOURCES_FAILED");
  assert.equal(errorCallbackCount, 1);

  controller.destroy();
});

test("guards against race conditions when sources update mid-flight", async () => {
  const { loader } = createMockLoader({
    "https://cdn.example.com/slow-old.jpg": (source, signal) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          resolve({
            src: source.src,
            naturalWidth: 100,
            naturalHeight: 100,
            aspectRatio: 1,
          });
        }, 60);
        signal.addEventListener("abort", () => {
          clearTimeout(timer);
          reject(new Error("aborted"));
        });
      }),
    "https://cdn.example.com/fast-new.jpg": async (source) => ({
      src: source.src,
      naturalWidth: 300,
      naturalHeight: 200,
      aspectRatio: 1.5,
    }),
  });

  const controller = createImageController({
    sources: ["https://cdn.example.com/slow-old.jpg"],
    retries: 0,
    cache: false,
    loader,
  });

  const firstLoad = controller.load();
  const secondLoad = controller.update({
    sources: ["https://cdn.example.com/fast-new.jpg"],
  });

  await Promise.all([firstLoad, secondLoad]);

  const snap = controller.getSnapshot();
  assert.equal(snap.status, "loaded");
  assert.equal(snap.activeSrc, "https://cdn.example.com/fast-new.jpg");
  assert.equal(snap.naturalWidth, 300);

  controller.destroy();
});

test("locks aspect ratio and container dimensions before and after load for zero CLS", async () => {
  assert.deepEqual(parseAspectRatio("16/9"), {
    ratio: 16 / 9,
    css: "16 / 9",
  });
  assert.deepEqual(parseAspectRatio("4:3"), {
    ratio: 4 / 3,
    css: "4 / 3",
  });
  assert.deepEqual(parseAspectRatio(2), {
    ratio: 2,
    css: "2",
  });
  assert.equal(parseAspectRatio("invalid"), null);

  const { loader } = createMockLoader({
    "https://cdn.example.com/cover.jpg": async (source) => ({
      src: source.src,
      naturalWidth: 500,
      naturalHeight: 500,
      aspectRatio: 1,
    }),
  });

  const controller = createImageController({
    sources: ["https://cdn.example.com/cover.jpg"],
    aspectRatio: "16/9",
    fit: "cover",
    position: "top",
    cache: false,
    loader,
  });

  const before = controller.getSnapshot();
  assert.equal(before.cssAspectRatio, "16 / 9");
  assert.equal(before.paddingBottomPercent, 56.25);
  assert.equal(before.containerStyle.aspectRatio, "16 / 9");
  assert.equal(before.containerStyle.contain, "layout paint");
  assert.equal(before.imageStyle.objectFit, "cover");
  assert.equal(before.imageStyle.objectPosition, "top");

  const after = await controller.load();
  assert.equal(after.cssAspectRatio, "16 / 9");
  assert.equal(after.containerStyle.aspectRatio, "16 / 9");

  controller.destroy();
});

test("locks intrinsic aspect ratio on first load so subsequent swaps do not shift layout", async () => {
  const { loader } = createMockLoader({
    "https://cdn.example.com/first.jpg": async (source) => ({
      src: source.src,
      naturalWidth: 1200,
      naturalHeight: 600,
      aspectRatio: 2,
    }),
    "https://cdn.example.com/second.jpg": async (source) => ({
      src: source.src,
      naturalWidth: 400,
      naturalHeight: 800,
      aspectRatio: 0.5,
    }),
  });

  const controller = createImageController({
    sources: ["https://cdn.example.com/first.jpg"],
    lockOnFirstLoad: true,
    cache: false,
    loader,
  });

  const firstSnap = await controller.load();
  assert.equal(firstSnap.resolvedAspectRatio, 2);

  const secondSnap = await controller.update({
    sources: ["https://cdn.example.com/second.jpg"],
  });
  assert.equal(secondSnap.resolvedAspectRatio, 2);
  assert.equal(secondSnap.containerStyle.aspectRatio, "2");

  controller.destroy();
});

test("deduplicates concurrent in-flight probes and serves instant sync cache hits", async () => {
  let networkCalls = 0;

  const { loader } = createMockLoader({
    "https://cdn.example.com/avatar.png": async (source) => {
      networkCalls += 1;
      await new Promise((r) => setTimeout(r, 20));
      return {
        src: source.src,
        naturalWidth: 256,
        naturalHeight: 256,
        aspectRatio: 1,
      };
    },
  });

  const pool = createImagePool({
    loader,
    retries: 0,
    cacheOptions: { maxEntries: 50, failureTtlMs: 5000 },
  });

  const controllers = Array.from({ length: 5 }, () =>
    pool.create(["https://cdn.example.com/avatar.png"])
  );

  const results = await Promise.all(controllers.map((c) => c.load()));
  assert.equal(networkCalls, 1);
  for (const snap of results) {
    assert.equal(snap.status, "loaded");
    assert.equal(snap.activeSrc, "https://cdn.example.com/avatar.png");
  }

  const cachedController = pool.create(["https://cdn.example.com/avatar.png"]);
  assert.equal(cachedController.getSnapshot().status, "loaded");
  assert.equal(
    cachedController.getSnapshot().activeSrc,
    "https://cdn.example.com/avatar.png"
  );
  assert.equal(networkCalls, 1);

  for (const c of controllers) {
    c.destroy();
  }
  cachedController.destroy();
});

test("keeps a shared probe alive when one controller aborts", async () => {
  let loaderCalls = 0;
  let resolveProbe;

  const loader = (_source, signal) => {
    loaderCalls += 1;
    return new Promise((resolve, reject) => {
      resolveProbe = () =>
        resolve({
          src: "https://cdn.example.com/shared.png",
          naturalWidth: 256,
          naturalHeight: 256,
          aspectRatio: 1,
        });
      signal.addEventListener("abort", () => reject(new Error("aborted")), {
        once: true,
      });
    });
  };

  const pool = createImagePool({ loader, retries: 0 });
  const first = pool.create(["https://cdn.example.com/shared.png"]);
  const second = pool.create(["https://cdn.example.com/shared.png"]);

  const firstLoad = first.load();
  const secondLoad = second.load();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(loaderCalls, 1);

  first.abort();
  resolveProbe();

  const [firstSnap, secondSnap] = await Promise.all([firstLoad, secondLoad]);
  assert.equal(firstSnap.status, "idle");
  assert.equal(secondSnap.status, "loaded");
  assert.equal(secondSnap.activeSrc, "https://cdn.example.com/shared.png");
  assert.equal(loaderCalls, 1);

  first.destroy();
  second.destroy();
});

test("evicts oldest entries in bounded LRU cache", () => {
  const cache = createImageCache({ maxEntries: 2 });
  cache.setLoaded("a", {
    src: "a",
    naturalWidth: 10,
    naturalHeight: 10,
    aspectRatio: 1,
  });
  cache.setLoaded("b", {
    src: "b",
    naturalWidth: 10,
    naturalHeight: 10,
    aspectRatio: 1,
  });
  cache.get("a");
  cache.setLoaded("c", {
    src: "c",
    naturalWidth: 10,
    naturalHeight: 10,
    aspectRatio: 1,
  });

  assert.equal(cache.size, 2);
  assert.ok(cache.get("a"));
  assert.equal(cache.get("b"), undefined);
  assert.ok(cache.get("c"));
});

test("computes bounded exponential backoff with deterministic jitter", () => {
  const d1 = computeRetryDelay(
    1,
    { retryDelayMs: 200, maxRetryDelayMs: 1000, backoffFactor: 2, jitter: 0.25 },
    () => 0.5
  );
  const d2 = computeRetryDelay(
    2,
    { retryDelayMs: 200, maxRetryDelayMs: 1000, backoffFactor: 2, jitter: 0.25 },
    () => 1
  );
  const d3 = computeRetryDelay(
    5,
    { retryDelayMs: 200, maxRetryDelayMs: 1000, backoffFactor: 2, jitter: 0 },
    () => 0.5
  );

  assert.equal(d1, 200);
  assert.equal(d2, 500);
  assert.equal(d3, 1000);
});

test("generates XSS-safe deterministic SVG placeholders", () => {
  const svgA = createInitialsSvg("Ada Lovelace");
  const svgB = createInitialsSvg("Ada Lovelace");
  assert.equal(svgA, svgB);
  assert.ok(svgA.startsWith("data:image/svg+xml;charset=utf-8,"));
  const decoded = decodeURIComponent(svgA.split(",")[1]);
  assert.ok(decoded.includes(">AL</text>"));

  const xssSvg = createInitialsSvg(`<script>alert("x")</script>`);
  const decodedXss = decodeURIComponent(xssSvg.split(",")[1]);
  assert.equal(decodedXss.includes("<script>"), false);
  assert.ok(decodedXss.includes("&lt;script&gt;"));

  const colorSvg = createColorSvg("#1e293b", 16, 9);
  assert.ok(colorSvg.startsWith("data:image/svg+xml;charset=utf-8,"));

  const shimmerSvg = createShimmerSvg({ width: 320, height: 180 });
  assert.ok(shimmerSvg.startsWith("data:image/svg+xml;charset=utf-8,"));
});

test("binds to DOM elements and supports IntersectionObserver lazy loading", async () => {
  function createMockElement() {
    const attrs = new Map();
    return {
      style: {},
      decoding: "auto",
      setAttribute(k, v) {
        attrs.set(k, String(v));
      },
      getAttribute(k) {
        return attrs.has(k) ? attrs.get(k) : null;
      },
      removeAttribute(k) {
        attrs.delete(k);
      },
    };
  }

  let ioCallback = null;
  let disconnected = false;
  const prevIO = globalThis.IntersectionObserver;
  globalThis.IntersectionObserver = class {
    constructor(cb) {
      ioCallback = cb;
    }
    observe() {}
    disconnect() {
      disconnected = true;
    }
  };

  try {
    const { loader } = createMockLoader({
      "https://cdn.example.com/lazy.jpg": async (source) => ({
        src: source.src,
        naturalWidth: 800,
        naturalHeight: 600,
        aspectRatio: 800 / 600,
      }),
    });

    const controller = createImageController({
      sources: ["https://cdn.example.com/lazy.jpg"],
      aspectRatio: "4/3",
      placeholder: { color: "#111827" },
      cache: false,
      loader,
    });

    const container = createMockElement();
    const placeholderEl = createMockElement();
    const imgEl = createMockElement();

    const unbind = bindImageElement(controller, imgEl, {
      container,
      placeholderElement: placeholderEl,
      lazy: true,
      autoDestroy: true,
    });

    assert.equal(imgEl.getAttribute("src"), null);
    assert.equal(container.style.aspectRatio, "4 / 3");
    assert.equal(placeholderEl.getAttribute("aria-hidden"), "false");

    ioCallback([{ isIntersecting: true }]);
    await new Promise((r) => setTimeout(r, 15));

    assert.equal(disconnected, true);
    assert.equal(imgEl.getAttribute("src"), "https://cdn.example.com/lazy.jpg");
    assert.equal(imgEl.getAttribute("data-imgstead-status"), "loaded");
    assert.equal(placeholderEl.getAttribute("aria-hidden"), "true");

    unbind();
  } finally {
    globalThis.IntersectionObserver = prevIO;
  }
});

test("createBrowserImageLoader decodes via global Image constructor", async () => {
  const prevImage = globalThis.Image;
  globalThis.Image = class {
    constructor() {
      this.naturalWidth = 0;
      this.naturalHeight = 0;
      this.complete = false;
      this.currentSrc = "";
      this.onload = null;
      this.onerror = null;
    }
    decode() {
      return Promise.resolve();
    }
    set src(value) {
      this._src = value;
      if (!value) {
        return;
      }
      queueMicrotask(() => {
        this.currentSrc = value;
        this.naturalWidth = 1920;
        this.naturalHeight = 1080;
        this.complete = true;
        this.onload?.();
      });
    }
    get src() {
      return this._src;
    }
  };

  try {
    const loader = createBrowserImageLoader(true);
    const ac = new AbortController();
    const meta = await loader({ src: "https://cdn.example.com/hd.jpg" }, ac.signal);
    assert.equal(meta.naturalWidth, 1920);
    assert.equal(meta.naturalHeight, 1080);
    assert.equal(meta.aspectRatio, 1920 / 1080);
  } finally {
    globalThis.Image = prevImage;
  }
});

test("exposes identical API surface across ESM and CJS builds", () => {
  const expectedExports = [
    "ImageLoadError",
    "isImageLoadError",
    "buildSourceCacheKey",
    "createImageCache",
    "getDefaultImageCache",
    "computeRetryDelay",
    "defaultShouldRetry",
    "abortableDelay",
    "waitForOnlineIfOffline",
    "parseAspectRatio",
    "computeLayoutMetrics",
    "computeStyles",
    "toSvgDataUri",
    "createInitialsSvg",
    "createColorSvg",
    "createShimmerSvg",
    "resolveSourceInput",
    "createBrowserImageLoader",
    "createImageController",
    "preloadImage",
    "createImagePool",
    "bindImageElement",
  ];

  for (const name of expectedExports) {
    assert.equal(typeof cjsExports[name], "function", `Missing CJS export: ${name}`);
  }
});
