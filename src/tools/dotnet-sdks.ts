import { runPowerShell } from "../powershell.js";

interface DotnetSdk {
  version: string;
  path: string;
}

interface DotnetRuntime {
  name: string;
  version: string;
}

interface DotnetSdksResult {
  installed: boolean;
  sdks: DotnetSdk[];
  runtimes: DotnetRuntime[];
  globalJsonVersion: string | null;
  summary: string;
  recommendations: string[];
}

export async function dotnetSdks(): Promise<DotnetSdksResult> {
  const checkCommand = `Get-Command dotnet -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source`;
  const checkResult = await runPowerShell(checkCommand, { parseJson: false });

  if (!checkResult.success || !checkResult.data) {
    return {
      installed: false, sdks: [], runtimes: [], globalJsonVersion: null,
      summary: ".NET SDK is not installed.",
      recommendations: ["Install from https://dotnet.microsoft.com/download if you need .NET development."],
    };
  }

  const command = `$sdks = dotnet --list-sdks 2>$null
$runtimes = dotnet --list-runtimes 2>$null

$sdkList = @()
foreach ($line in $sdks) {
  if ($line -match "^([\\d.]+)\\s+\\[(.+)\\]") {
    $sdkList += [PSCustomObject]@{ Version = $Matches[1]; Path = $Matches[2] }
  }
}

$runtimeList = @()
foreach ($line in $runtimes) {
  if ($line -match "^([\\w.]+)\\s+([\\d.]+)") {
    $runtimeList += [PSCustomObject]@{ Name = $Matches[1]; Version = $Matches[2] }
  }
}

# Check for global.json in common locations
$globalJson = $null
$cwd = Get-Location
$testPath = $cwd.Path
while ($testPath) {
  $gjPath = Join-Path $testPath "global.json"
  if (Test-Path $gjPath) {
    $gj = Get-Content $gjPath | ConvertFrom-Json -ErrorAction SilentlyContinue
    if ($gj.sdk.version) { $globalJson = $gj.sdk.version }
    break
  }
  $parent = Split-Path $testPath -Parent
  if ($parent -eq $testPath) { break }
  $testPath = $parent
}

[PSCustomObject]@{
  SDKs = $sdkList
  Runtimes = $runtimeList
  GlobalJson = $globalJson
}`;

  const result = await runPowerShell(command, { timeout: 15000 });
  if (!result.success) throw new Error(`Failed to list .NET SDKs: ${result.error}`);

  const data = result.data as Record<string, unknown>;
  const rawSdks = Array.isArray(data.SDKs) ? data.SDKs : data.SDKs ? [data.SDKs] : [];
  const rawRuntimes = Array.isArray(data.Runtimes) ? data.Runtimes : data.Runtimes ? [data.Runtimes] : [];

  const sdks: DotnetSdk[] = rawSdks.map((s: Record<string, unknown>) => ({
    version: String(s.Version || ""),
    path: String(s.Path || ""),
  }));

  const runtimes: DotnetRuntime[] = rawRuntimes.map((r: Record<string, unknown>) => ({
    name: String(r.Name || ""),
    version: String(r.Version || ""),
  }));

  const globalJsonVersion = data.GlobalJson ? String(data.GlobalJson) : null;

  const recommendations: string[] = [];

  if (sdks.length === 0) {
    recommendations.push("No .NET SDKs installed. Install from https://dotnet.microsoft.com/download/dotnet");
  }

  if (sdks.length > 5) {
    recommendations.push(`${sdks.length} SDK versions installed. Consider removing old ones to save space: dotnet-core-uninstall tool.`);
  }

  if (globalJsonVersion) {
    const hasMatchingSdk = sdks.some((s) => s.version.startsWith(globalJsonVersion));
    if (!hasMatchingSdk) {
      recommendations.push(`⚠️ global.json requires SDK ${globalJsonVersion} but it's not installed!`);
    } else {
      recommendations.push(`global.json pins SDK to ${globalJsonVersion} (installed ✓)`);
    }
  }

  // Check for EOL versions
  const majorVersions = sdks.map((s) => parseInt(s.version.split(".")[0], 10));
  const oldVersions = majorVersions.filter((v) => v < 6);
  if (oldVersions.length > 0) {
    recommendations.push("Old .NET SDK versions (<6.0) detected. These are end-of-life. Consider removing.");
  }

  if (recommendations.length === 0) {
    recommendations.push(".NET SDK setup looks good.");
  }

  return {
    installed: true,
    sdks,
    runtimes,
    globalJsonVersion,
    summary: [
      `.NET SDKs: ${sdks.length} installed | Runtimes: ${runtimes.length}`,
      globalJsonVersion ? `global.json: ${globalJsonVersion}` : "",
      "",
      "SDKs:",
      ...sdks.map((s) => `  - ${s.version}`),
      "",
      "Runtimes:",
      ...runtimes.slice(0, 10).map((r) => `  - ${r.name} ${r.version}`),
      runtimes.length > 10 ? `  ... and ${runtimes.length - 10} more` : "",
    ].filter(Boolean).join("\n"),
    recommendations,
  };
}
