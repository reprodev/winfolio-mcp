import { runPowerShell } from "../powershell.js";

interface ProfileInfo {
  path: string;
  exists: boolean;
  sizeByte: number;
  lineCount: number;
  loadTimeMs: number | null;
  modules: string[];
  aliases: number;
}

interface PowershellProfileResult {
  profiles: ProfileInfo[];
  totalLoadTimeMs: number | null;
  summary: string;
  recommendations: string[];
}

export async function powershellProfile(): Promise<PowershellProfileResult> {
  const command = `$profiles = @()

$profilePaths = @{
  "CurrentUser, CurrentHost" = $PROFILE.CurrentUserCurrentHost
  "CurrentUser, AllHosts" = $PROFILE.CurrentUserAllHosts
  "AllUsers, CurrentHost" = $PROFILE.AllUsersCurrentHost
  "AllUsers, AllHosts" = $PROFILE.AllUsersAllHosts
}

foreach ($entry in $profilePaths.GetEnumerator()) {
  $path = $entry.Value
  $exists = Test-Path $path
  $size = 0
  $lines = 0
  $modules = @()

  if ($exists) {
    $file = Get-Item $path
    $size = $file.Length
    $content = Get-Content $path -ErrorAction SilentlyContinue
    $lines = ($content | Measure-Object).Count

    # Find Import-Module and using module statements
    $modules = @($content | Where-Object { $_ -match "^\\s*(Import-Module|using module)\\s+(.+)" } | ForEach-Object {
      if ($_ -match "(Import-Module|using module)\\s+['\"]?([^'\"\\s;]+)") { $Matches[2] }
    })
  }

  $profiles += [PSCustomObject]@{
    Name = $entry.Key
    Path = $path
    Exists = $exists
    SizeBytes = $size
    LineCount = $lines
    Modules = $modules
  }
}

# Measure profile load time (approximate by timing a new PS session)
$loadTimeMs = $null
try {
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  $null = powershell.exe -NoLogo -NoProfile -Command "exit" 2>$null
  $noProfileTime = $sw.ElapsedMilliseconds
  $sw.Restart()
  $null = powershell.exe -NoLogo -Command "exit" 2>$null
  $withProfileTime = $sw.ElapsedMilliseconds
  $loadTimeMs = [math]::Max(0, $withProfileTime - $noProfileTime)
} catch {}

# Count aliases defined
$aliasCount = (Get-Alias | Where-Object { $_.Options -notmatch "ReadOnly|Constant" } | Measure-Object).Count

[PSCustomObject]@{
  Profiles = $profiles
  LoadTimeMs = $loadTimeMs
  AliasCount = $aliasCount
}`;

  const result = await runPowerShell(command, { timeout: 30000 });
  if (!result.success) throw new Error(`Failed to analyze PowerShell profile: ${result.error}`);

  const data = result.data as Record<string, unknown>;
  const rawProfiles = Array.isArray(data.Profiles) ? data.Profiles : data.Profiles ? [data.Profiles] : [];
  const totalLoadTimeMs = data.LoadTimeMs != null ? Number(data.LoadTimeMs) : null;
  const aliasCount = Number(data.AliasCount) || 0;

  const profiles: ProfileInfo[] = rawProfiles.map((p: Record<string, unknown>) => ({
    path: String(p.Path || ""),
    exists: Boolean(p.Exists),
    sizeByte: Number(p.SizeBytes) || 0,
    lineCount: Number(p.LineCount) || 0,
    loadTimeMs: null,
    modules: Array.isArray(p.Modules) ? p.Modules.map(String) : [],
    aliases: 0,
  }));

  // Set alias count on the first profile
  if (profiles.length > 0) {
    profiles[0].aliases = aliasCount;
  }

  const recommendations: string[] = [];
  const existingProfiles = profiles.filter((p) => p.exists);

  if (existingProfiles.length === 0) {
    recommendations.push("No PowerShell profile files exist. Create one at $PROFILE for custom aliases and functions.");
  }

  if (totalLoadTimeMs !== null && totalLoadTimeMs > 2000) {
    recommendations.push(
      `⚠️ Profile adds ~${totalLoadTimeMs}ms to PowerShell startup. Consider lazy-loading modules or using -NoProfile for scripts.`
    );
  } else if (totalLoadTimeMs !== null && totalLoadTimeMs > 500) {
    recommendations.push(`Profile adds ~${totalLoadTimeMs}ms to startup. Acceptable but could be optimized.`);
  }

  for (const p of existingProfiles) {
    if (p.modules.length > 5) {
      recommendations.push(`${p.path.split("\\").pop()} imports ${p.modules.length} modules — consider lazy-loading with module autoload.`);
    }
  }

  if (existingProfiles.some((p) => p.lineCount > 200)) {
    recommendations.push("Profile is over 200 lines. Consider splitting into separate function files for maintainability.");
  }

  if (recommendations.length === 0) {
    recommendations.push("PowerShell profile configuration looks clean.");
  }

  return {
    profiles,
    totalLoadTimeMs,
    summary: [
      `PowerShell Profiles: ${existingProfiles.length} active | Load overhead: ${totalLoadTimeMs !== null ? totalLoadTimeMs + "ms" : "unknown"}`,
      `Custom aliases: ${aliasCount}`,
      "",
      ...profiles.map((p) => {
        const icon = p.exists ? "✓" : "○";
        const details = p.exists ? `${p.lineCount} lines, ${p.modules.length} module imports` : "not created";
        return `  ${icon} ${p.path.split("\\").pop()} — ${details}`;
      }),
    ].join("\n"),
    recommendations,
  };
}
