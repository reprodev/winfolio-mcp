import { runPowerShell } from "../powershell.js";

interface NpmPackage {
  name: string;
  version: string;
  description: string;
}

interface NpmGlobalPackagesResult {
  installed: boolean;
  packages: NpmPackage[];
  totalCount: number;
  summary: string;
  recommendations: string[];
}

// Known packages that are commonly outdated or have security issues
const DEPRECATED_PACKAGES: Record<string, string> = {
  "create-react-app": "Deprecated — use 'npm create vite@latest' or Next.js instead",
  "node-sass": "Deprecated — switch to 'sass' (Dart Sass)",
  "request": "Deprecated — use 'node-fetch', 'axios', or built-in fetch",
  "tslint": "Deprecated — switch to ESLint with @typescript-eslint",
  "bower": "Deprecated — use npm/yarn/pnpm directly",
  "gulp-cli": "Consider modern alternatives like esbuild or Vite",
  "grunt-cli": "Consider modern alternatives like esbuild or Vite",
};

export async function npmGlobalPackages(): Promise<NpmGlobalPackagesResult> {
  // Check if npm is available
  const checkCommand = `Get-Command npm -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source`;
  const checkResult = await runPowerShell(checkCommand, { parseJson: false });

  if (!checkResult.success || !checkResult.data) {
    return {
      installed: false,
      packages: [],
      totalCount: 0,
      summary: "npm is not installed or not in PATH.",
      recommendations: ["npm not found. Install Node.js from https://nodejs.org to get npm."],
    };
  }

  // List global packages
  const listCommand = `npm list -g --depth=0 --json 2>$null`;
  const result = await runPowerShell(listCommand, { timeout: 30000 });

  const packages: NpmPackage[] = [];

  if (result.success && result.data) {
    const data = result.data as Record<string, unknown>;
    const deps = (data.dependencies || {}) as Record<string, unknown>;

    for (const [name, info] of Object.entries(deps)) {
      const pkg = info as Record<string, unknown>;
      packages.push({
        name,
        version: String(pkg.version || ""),
        description: "",
      });
    }
  }

  // Check for outdated packages
  let outdatedCount = 0;
  try {
    const outdatedCommand = `npm outdated -g --json 2>$null`;
    const outdatedResult = await runPowerShell(outdatedCommand, { timeout: 20000 });
    if (outdatedResult.success && outdatedResult.data && typeof outdatedResult.data === "object") {
      outdatedCount = Object.keys(outdatedResult.data as object).length;
    }
  } catch {
    // Outdated check is best-effort
  }

  // Build recommendations
  const recommendations: string[] = [];

  // Check for deprecated packages
  const deprecated = packages.filter((p) => DEPRECATED_PACKAGES[p.name]);
  if (deprecated.length > 0) {
    for (const pkg of deprecated) {
      recommendations.push(`⚠️ ${pkg.name}@${pkg.version}: ${DEPRECATED_PACKAGES[pkg.name]}`);
    }
  }

  if (outdatedCount > 0) {
    recommendations.push(
      `${outdatedCount} package(s) have newer versions. Run 'npm update -g' to update all, or 'npm outdated -g' to see details.`
    );
  }

  if (packages.length > 20) {
    recommendations.push(
      `${packages.length} global packages installed. Consider using 'npx' for one-off tools instead of global installs.`
    );
  }

  // Check for multiple package managers globally installed
  const managers = packages.filter((p) => ["yarn", "pnpm", "bun"].includes(p.name));
  if (managers.length > 1) {
    recommendations.push(
      `Multiple package managers globally installed: ${managers.map((m) => m.name).join(", ")}. Consider standardizing on one.`
    );
  }

  if (recommendations.length === 0) {
    recommendations.push("Global npm packages look good. No deprecated or problematic packages detected.");
  }

  // Build summary
  const summaryLines = [
    `npm Global Packages: ${packages.length} installed${outdatedCount > 0 ? ` (${outdatedCount} outdated)` : ""}`,
    "",
    ...packages.slice(0, 20).map((p) => {
      const flag = DEPRECATED_PACKAGES[p.name] ? " ⚠️" : "";
      return `  - ${p.name}@${p.version}${flag}`;
    }),
  ];

  if (packages.length > 20) {
    summaryLines.push(`  ... and ${packages.length - 20} more`);
  }

  return {
    installed: true,
    packages,
    totalCount: packages.length,
    summary: summaryLines.join("\n"),
    recommendations,
  };
}
