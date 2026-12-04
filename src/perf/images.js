/**
 * Image heuristics: rasters downloaded much larger than displayed, and images
 * whose box is not reserved before they load.
 */

/**
 * Runs inside the page (self-contained). SVGs are skipped (an intrinsic vector
 * size is not a byte cost); object-fit cover/none scales to the box height, so
 * the needed width accounts for it; an image is "without dimensions" only when
 * nothing reserves its box: no width+height attributes, no CSS width AND
 * height, no aspect-ratio.
 */
export function inspectImages() {
  const dpr = window.devicePixelRatio || 1;
  const fileOf = (url) => url.split(/[?#]/)[0].split("/").slice(-1)[0];
  const label = (img) => fileOf(img.currentSrc || img.src || "").slice(0, 60) || "img";
  const isSvg = (url) => /^data:image\/svg\+xml/i.test(url) || /\.svg$/i.test(fileOf(url));
  const isAuto = (img, property) => {
    const value = img.computedStyleMap?.().get(property);
    return value ? String(value) === "auto" : true;
  };
  const bytesOf = (url) => {
    const entry = performance.getEntriesByName(url, "resource")[0];
    return entry ? entry.encodedBodySize || entry.transferSize || null : null;
  };
  const oversized = [];
  const withoutDimensions = [];
  for (const img of document.images) {
    const rect = img.getBoundingClientRect();
    const url = img.currentSrc || img.src || "";
    if (!img.complete || rect.width < 2 || rect.height < 2 || !img.naturalWidth || isSvg(url)) continue;
    const style = getComputedStyle(img);
    const scalesToHeight = style.objectFit === "cover" || style.objectFit === "none";
    const displayedWidth = scalesToHeight
      ? Math.max(rect.width, (rect.height * img.naturalWidth) / img.naturalHeight)
      : rect.width;
    const needed = displayedWidth * dpr;
    if (img.naturalWidth > needed * 1.5 && img.naturalWidth - needed > 200)
      oversized.push({
        target: label(img),
        url,
        natural: img.naturalWidth,
        displayed: Math.round(displayedWidth),
        dpr,
        bytes: bytesOf(url),
      });
    const hasAttributes = img.hasAttribute("width") && img.hasAttribute("height");
    const hasAspect = style.aspectRatio && style.aspectRatio !== "auto";
    const sizedByCss = !isAuto(img, "width") && !isAuto(img, "height");
    const outOfFlow = style.position === "absolute" || style.position === "fixed" || style.objectFit !== "fill";
    if (!hasAttributes && !hasAspect && !sizedByCss && !outOfFlow) withoutDimensions.push({ target: label(img) });
  }
  return { oversized: oversized.slice(0, 5), withoutDimensions: withoutDimensions.slice(0, 5) };
}

/**
 * Pure: drops oversized entries the network says are SVG (an extensionless
 * URL served as image/svg+xml).
 *
 * @param {ReturnType<typeof inspectImages>} images
 * @param {Array<{ url: string, headers: Record<string, string> }>} ledger
 */
export function withoutVectorImages(images, ledger) {
  const svg = new Set(
    ledger.filter((entry) => /image\/svg\+xml/i.test(entry.headers?.["content-type"] ?? "")).map((e) => e.url),
  );
  return { ...images, oversized: images.oversized.filter((img) => !svg.has(img.url)) };
}

/** "1.64 MB", "250 KB". */
export function formatBytes(bytes) {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(2)} MB` : `${Math.round(bytes / 1024)} KB`;
}
