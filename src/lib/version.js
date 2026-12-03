import { readFileSync } from "node:fs";

let cached;

/** qa-sweep's own version, read once from package.json. */
export function readPackageVersion() {
  cached ??= JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")).version;
  return cached;
}
