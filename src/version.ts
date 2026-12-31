import { readFileSync } from "node:fs";

// Single source of truth for the version: package.json.
// Resolved relative to the compiled file (dist/version.js -> ../package.json),
// which also works when installed from npm since package.json is always included.
const pkg = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf-8")
) as { version: string };

export const VERSION: string = pkg.version;
