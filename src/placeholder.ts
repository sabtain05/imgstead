import type { InitialsSvgOptions, ShimmerSvgOptions } from "./types.js";

const DEFAULT_PALETTE = [
  "#0f766e",
  "#1d4ed8",
  "#4338ca",
  "#7c3aed",
  "#be123c",
  "#b45309",
  "#047857",
  "#0369a1",
  "#6d28d9",
  "#c2410c",
] as const;

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function hashString(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function extractInitials(name: string, maxInitials: number): string {
  const cleaned = name.trim().replace(/\s+/g, " ");
  if (!cleaned) {
    return "?";
  }
  const parts = cleaned.split(" ").filter(Boolean);
  if (parts.length === 1) {
    return parts[0]!.slice(0, maxInitials).toUpperCase();
  }
  const selected: string[] = [];
  selected.push(parts[0]!.charAt(0));
  if (maxInitials > 1) {
    selected.push(parts[parts.length - 1]!.charAt(0));
  }
  if (maxInitials > 2) {
    for (let i = 1; i < parts.length - 1 && selected.length < maxInitials; i++) {
      selected.splice(selected.length - 1, 0, parts[i]!.charAt(0));
    }
  }
  return selected.join("").toUpperCase();
}

export function toSvgDataUri(svg: string): string {
  const compact = svg.replace(/\s+/g, " ").trim();
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(compact)}`;
}

export function createInitialsSvg(
  name: string,
  options: InitialsSvgOptions = {}
): string {
  const size = Math.max(16, Math.round(options.size ?? 128));
  const maxInitials = Math.max(1, Math.min(3, Math.round(options.maxInitials ?? 2)));
  const initials = extractInitials(name, maxInitials);
  const bg =
    options.background ??
    DEFAULT_PALETTE[hashString(name || "?") % DEFAULT_PALETTE.length]!;
  const color = options.color ?? "#ffffff";
  const fontFamily =
    options.fontFamily ??
    "system-ui, -apple-system, BlinkMacSystemFont, Segoe UI, Roboto, sans-serif";
  const fontWeight = options.fontWeight ?? 600;
  const fontSize = Math.round(size * (options.fontSizeRatio ?? 0.42));
  const radius = Math.max(0, options.radius ?? 0);

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="${escapeXml(name || initials)}">` +
    `<rect width="${size}" height="${size}" rx="${radius}" fill="${escapeXml(bg)}"/>` +
    `<text x="50%" y="50%" dy="0.35em" text-anchor="middle" fill="${escapeXml(color)}" font-family="${escapeXml(fontFamily)}" font-size="${fontSize}" font-weight="${escapeXml(String(fontWeight))}">${escapeXml(initials)}</text>` +
    `</svg>`;

  return toSvgDataUri(svg);
}

export function createColorSvg(
  color: string,
  width = 16,
  height = 9
): string {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="${escapeXml(color)}"/></svg>`;
  return toSvgDataUri(svg);
}

export function createShimmerSvg(options: ShimmerSvgOptions = {}): string {
  const width = Math.max(1, Math.round(options.width ?? 400));
  const height = Math.max(1, Math.round(options.height ?? 300));
  const baseColor = options.baseColor ?? "#e2e8f0";
  const highlightColor = options.highlightColor ?? "#f1f5f9";
  const durationSec = Math.max(0.2, options.durationSec ?? 1.4);

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none">` +
    `<defs><linearGradient id="g"><stop stop-color="${escapeXml(baseColor)}" offset="20%"/><stop stop-color="${escapeXml(highlightColor)}" offset="50%"/><stop stop-color="${escapeXml(baseColor)}" offset="80%"/></linearGradient></defs>` +
    `<rect width="${width}" height="${height}" fill="${escapeXml(baseColor)}"/>` +
    `<rect id="r" width="${width}" height="${height}" fill="url(#g)"/>` +
    `<animate xlink:href="#r" attributeName="x" from="-${width}" to="${width}" dur="${durationSec}s" repeatCount="indefinite"/>` +
    `</svg>`;

  return toSvgDataUri(svg);
}
