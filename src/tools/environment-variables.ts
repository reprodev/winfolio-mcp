import { runPowerShell } from "../powershell.js";

interface PathAnalysis {
  totalEntries: number;
  duplicates: string[];
  missingDirs: string[];
  pathLength: number;
  maxRecommended: number;
}

interface EnvVarInfo {
  name: string;
  value: string;
  scope: "user" | "system";
}

interface EnvironmentVariablesResult {
  pathAnalysis: PathAnalysis;
  keyVars: EnvVarInfo[];
  summary: string;
  recommendations: string[];
}

export async function environmentVariables(params?: {
  search?: string;
}): Promise<EnvironmentVariablesResult> {
  const { search } = params || {};

  // Analyze PATH variable
  const pathCommand = `$userPath = [Environment]::GetEnvironmentVariable("PATH", "User") -split ";"
$sysPath = [Environment]::GetEnvironmentVariable("PATH", "Machine") -split ";"
$allPath = ($sysPath + $userPath) | Where-Object { $_ -ne "" }

# Find duplicates (case-insensitive)
$seen = @{}
$duplicates = @()
foreach ($p in $allPath) {
  $lower = $p.ToLower().TrimEnd("\\")
  if ($seen.ContainsKey($lower)) {
    $duplicates += $p
  } else {
    $seen[$lower] = $true
  }
}

# Find missing directories
$missing = @()
foreach ($p in $allPath) {
  if ($p -and -not (Test-Path $p -ErrorAction SilentlyContinue)) {
    $missing += $p
  }
}

$fullPath = [Environment]::GetEnvironmentVariable("PATH", "Machine") + ";" + [Environment]::GetEnvironmentVariable("PATH", "User")

[PSCustomObject]@{
  TotalEntries = $allPath.Count
  Duplicates = $duplicates
  MissingDirs = $missing
  PathLength = $fullPath.Length
}`;

  // Get key environment variables
  const searchFilter = search
    ? `| Where-Object { $_.Name -like "*${search}*" -or $_.Value -like "*${search}*" }`
    : `| Where-Object { $_.Name -in @("JAVA_HOME","GOPATH","GOROOT","PYTHONPATH","NODE_ENV","RUST_HOME","CARGO_HOME","DOTNET_ROOT","ANDROID_HOME","GRADLE_HOME","MAVEN_HOME","NVM_HOME","PNPM_HOME","TEMP","TMP","USERPROFILE","APPDATA","ProgramFiles","ProgramFiles(x86)","windir","COMPUTERNAME","USERNAME","HOMEPATH") }`;

  const varsCommand = `$vars = @()
# System vars
[Environment]::GetEnvironmentVariables("Machine").GetEnumerator() | ForEach-Object {
  $vars += [PSCustomObject]@{ Name = $_.Key; Value = $_.Value; Scope = "system" }
}
# User vars
[Environment]::GetEnvironmentVariables("User").GetEnumerator() | ForEach-Object {
  $vars += [PSCustomObject]@{ Name = $_.Key; Value = $_.Value; Scope = "user" }
}
$vars | Sort-Object Name ${searchFilter} | Select-Object -First 40`;

  const [pathResult, varsResult] = await Promise.all([
    runPowerShell(pathCommand),
    runPowerShell(varsCommand, { timeout: 10000 }),
  ]);

  if (!pathResult.success) {
    throw new Error(`Failed to analyze PATH: ${pathResult.error}`);
  }

  const pathData = pathResult.data as Record<string, unknown>;

  const pathAnalysis: PathAnalysis = {
    totalEntries: Number(pathData.TotalEntries) || 0,
    duplicates: Array.isArray(pathData.Duplicates) ? pathData.Duplicates.map(String) : pathData.Duplicates ? [String(pathData.Duplicates)] : [],
    missingDirs: Array.isArray(pathData.MissingDirs) ? pathData.MissingDirs.map(String) : pathData.MissingDirs ? [String(pathData.MissingDirs)] : [],
    pathLength: Number(pathData.PathLength) || 0,
    maxRecommended: 2047,
  };

  // Parse env vars
  const rawVars = varsResult.success
    ? Array.isArray(varsResult.data) ? varsResult.data : varsResult.data ? [varsResult.data] : []
    : [];

  const keyVars: EnvVarInfo[] = rawVars.map((v: Record<string, unknown>) => ({
    name: String(v.Name || ""),
    value: String(v.Value || ""),
    scope: String(v.Scope || "system") as "user" | "system",
  }));

  // Build recommendations
  const recommendations: string[] = [];

  if (pathAnalysis.duplicates.length > 0) {
    recommendations.push(
      `⚠️ ${pathAnalysis.duplicates.length} duplicate PATH entries: ${pathAnalysis.duplicates.slice(0, 3).join(", ")}${pathAnalysis.duplicates.length > 3 ? "..." : ""}. Remove duplicates to keep PATH clean.`
    );
  }

  if (pathAnalysis.missingDirs.length > 0) {
    recommendations.push(
      `⚠️ ${pathAnalysis.missingDirs.length} PATH entries point to non-existent directories: ${pathAnalysis.missingDirs.slice(0, 3).join(", ")}${pathAnalysis.missingDirs.length > 3 ? "..." : ""}. These can be safely removed.`
    );
  }

  if (pathAnalysis.pathLength > pathAnalysis.maxRecommended) {
    recommendations.push(
      `⚠️ PATH is ${pathAnalysis.pathLength} chars (max recommended: ${pathAnalysis.maxRecommended}). Very long PATH can cause issues. Remove unused entries.`
    );
  } else if (pathAnalysis.pathLength > 1500) {
    recommendations.push(
      `PATH is ${pathAnalysis.pathLength} chars — getting long but still within limits (max: ${pathAnalysis.maxRecommended}).`
    );
  }

  if (pathAnalysis.totalEntries > 40) {
    recommendations.push(
      `${pathAnalysis.totalEntries} PATH entries is very high. Consider consolidating tools into fewer directories.`
    );
  }

  if (recommendations.length === 0) {
    recommendations.push("Environment variables and PATH look clean. No issues detected.");
  }

  // Build summary
  const summaryLines = [
    `PATH Analysis:`,
    `  Entries: ${pathAnalysis.totalEntries} | Length: ${pathAnalysis.pathLength}/${pathAnalysis.maxRecommended} chars`,
    `  Duplicates: ${pathAnalysis.duplicates.length} | Missing dirs: ${pathAnalysis.missingDirs.length}`,
    "",
    `Key Environment Variables:`,
    ...keyVars.slice(0, 15).map((v) => {
      const val = v.value.length > 60 ? v.value.substring(0, 60) + "..." : v.value;
      return `  - ${v.name} = ${val} [${v.scope}]`;
    }),
  ];

  if (keyVars.length > 15) {
    summaryLines.push(`  ... and ${keyVars.length - 15} more`);
  }

  return {
    pathAnalysis,
    keyVars,
    summary: summaryLines.join("\n"),
    recommendations,
  };
}
