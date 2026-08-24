import { runPowerShell } from "../powershell.js";

interface ClearTempResult {
  totalFreedMB: number;
  filesDeleted: number;
  errors: number;
  locations: TempLocation[];
  summary: string;
  recommendations: string[];
}

interface TempLocation {
  path: string;
  freedMB: number;
  filesDeleted: number;
  errors: number;
}

export async function clearTempFiles(params?: {
  includeUserTemp?: boolean;
  includeSystemTemp?: boolean;
  includeWindowsTemp?: boolean;
  olderThanDays?: number;
}): Promise<ClearTempResult> {
  const {
    includeUserTemp = true,
    includeSystemTemp = true,
    includeWindowsTemp = false, // More aggressive, disabled by default
    olderThanDays = 1,
  } = params || {};

  // Build the list of temp directories to clean
  const tempDirs: string[] = [];
  if (includeUserTemp) tempDirs.push("$env:TEMP");
  if (includeSystemTemp) tempDirs.push("$env:SystemRoot\\Temp");
  if (includeWindowsTemp) tempDirs.push("$env:SystemRoot\\Prefetch");

  if (tempDirs.length === 0) {
    throw new Error("At least one temp location must be enabled.");
  }

  // PowerShell script to measure and clean each temp directory
  const script = `
$results = @()
$cutoffDate = (Get-Date).AddDays(-${olderThanDays})
$tempPaths = @(${tempDirs.map((d) => `"${d}"`).join(", ")})

foreach ($tempPath in $tempPaths) {
  $resolvedPath = [System.Environment]::ExpandEnvironmentVariables($tempPath)
  if (-not (Test-Path $resolvedPath)) {
    $results += [PSCustomObject]@{
      Path = $resolvedPath
      FreedMB = 0
      FilesDeleted = 0
      Errors = 0
    }
    continue
  }

  $sizeBefore = (Get-ChildItem -Path $resolvedPath -Recurse -Force -ErrorAction SilentlyContinue |
    Measure-Object -Property Length -Sum).Sum

  $deleted = 0
  $errors = 0

  Get-ChildItem -Path $resolvedPath -Recurse -Force -File -ErrorAction SilentlyContinue |
    Where-Object { $_.LastWriteTime -lt $cutoffDate } |
    ForEach-Object {
      try {
        Remove-Item -Path $_.FullName -Force -ErrorAction Stop
        $deleted++
      } catch {
        $errors++
      }
    }

  # Also try to remove empty directories
  Get-ChildItem -Path $resolvedPath -Recurse -Force -Directory -ErrorAction SilentlyContinue |
    Sort-Object { $_.FullName.Length } -Descending |
    ForEach-Object {
      $items = Get-ChildItem -Path $_.FullName -Force -ErrorAction SilentlyContinue
      if (-not $items) {
        try { Remove-Item -Path $_.FullName -Force -ErrorAction Stop } catch {}
      }
    }

  $sizeAfter = (Get-ChildItem -Path $resolvedPath -Recurse -Force -ErrorAction SilentlyContinue |
    Measure-Object -Property Length -Sum).Sum

  $freedBytes = [math]::Max(0, ($sizeBefore - $sizeAfter))

  $results += [PSCustomObject]@{
    Path = $resolvedPath
    FreedMB = [math]::Round($freedBytes / 1MB, 1)
    FilesDeleted = $deleted
    Errors = $errors
  }
}

$results
`;

  const result = await runPowerShell(script, { timeout: 60000 });

  if (!result.success) {
    throw new Error(`Failed to clear temp files: ${result.error}`);
  }

  // Parse results
  const rawLocations = Array.isArray(result.data) ? result.data : result.data ? [result.data] : [];
  const locations: TempLocation[] = rawLocations.map((loc: Record<string, unknown>) => ({
    path: String(loc.Path || ""),
    freedMB: Number(loc.FreedMB) || 0,
    filesDeleted: Number(loc.FilesDeleted) || 0,
    errors: Number(loc.Errors) || 0,
  }));

  const totalFreedMB = locations.reduce((sum, loc) => sum + loc.freedMB, 0);
  const filesDeleted = locations.reduce((sum, loc) => sum + loc.filesDeleted, 0);
  const errors = locations.reduce((sum, loc) => sum + loc.errors, 0);

  // Build recommendations
  const recommendations: string[] = [];

  if (totalFreedMB > 500) {
    recommendations.push(
      `Freed ${(totalFreedMB / 1024).toFixed(1)}GB — temp files were significantly bloated. Consider running this periodically.`
    );
  } else if (totalFreedMB > 100) {
    recommendations.push(`Freed ${totalFreedMB}MB of temp files. This is a normal amount of buildup.`);
  } else if (totalFreedMB < 10) {
    recommendations.push("Temp directories were already fairly clean. Not much to free.");
  }

  if (errors > 0) {
    recommendations.push(
      `${errors} file(s) couldn't be deleted (likely in use by running programs). This is normal.`
    );
  }

  if (!includeWindowsTemp) {
    recommendations.push(
      "Tip: Set includeWindowsTemp=true to also clean Prefetch files (safe but may slow first launch of apps briefly)."
    );
  }

  if (recommendations.length === 0) {
    recommendations.push("Temp files cleaned successfully.");
  }

  // Build summary
  const summaryLines = [
    `✓ Temp file cleanup complete`,
    `  Total freed: ${totalFreedMB > 1024 ? `${(totalFreedMB / 1024).toFixed(1)}GB` : `${totalFreedMB}MB`}`,
    `  Files deleted: ${filesDeleted}`,
    `  Errors (in-use files): ${errors}`,
    "",
    "Locations cleaned:",
    ...locations.map(
      (loc) => `  - ${loc.path}: ${loc.freedMB}MB freed, ${loc.filesDeleted} files deleted`
    ),
  ];

  return {
    totalFreedMB,
    filesDeleted,
    errors,
    locations,
    summary: summaryLines.join("\n"),
    recommendations,
  };
}
