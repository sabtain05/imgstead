import { readFileSync, writeFileSync, rmSync } from "node:fs";
import { resolve } from "node:path";

const root = process.cwd();
const tmpDir = resolve(root, "dist/.tmp-esm");
const distDir = resolve(root, "dist");

const moduleOrder = [
  "errors",
  "cache",
  "retry",
  "layout",
  "placeholder",
  "loader",
  "controller",
  "dom",
];

const exportedSymbols = [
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

function stripImportsAndExports(source) {
  return source
    .replace(/^import\s+[\s\S]*?from\s+["'][^"']+["'];?\s*$/gm, "")
    .replace(/^export\s+(?=(?:async\s+)?(?:function|class|const|let|var)\b)/gm, "")
    .trim();
}

const chunks = moduleOrder.map((name) => {
  const filePath = resolve(tmpDir, `${name}.js`);
  return stripImportsAndExports(readFileSync(filePath, "utf8"));
});

const body = chunks.join("\n\n");
const esmContent = `${body}\n\nexport {\n  ${exportedSymbols.join(",\n  ")}\n};\n`;
const cjsContent = `"use strict";\n\n${body}\n\nmodule.exports = {\n  ${exportedSymbols.join(",\n  ")}\n};\n`;

writeFileSync(resolve(distDir, "index.mjs"), esmContent, "utf8");
writeFileSync(resolve(distDir, "index.cjs"), cjsContent, "utf8");

const typeFiles = ["types", ...moduleOrder];
const dtsChunks = typeFiles.map((name) => {
  const filePath = resolve(tmpDir, `${name}.d.ts`);
  return readFileSync(filePath, "utf8")
    .replace(/^import\s+[\s\S]*?from\s+["'][^"']+["'];?\s*$/gm, "")
    .trim();
});

const dtsContent = `${dtsChunks.join("\n\n")}\n`;
writeFileSync(resolve(distDir, "index.d.ts"), dtsContent, "utf8");
writeFileSync(resolve(distDir, "index.d.mts"), dtsContent, "utf8");
writeFileSync(resolve(distDir, "index.d.cts"), dtsContent, "utf8");

rmSync(tmpDir, { recursive: true, force: true });
