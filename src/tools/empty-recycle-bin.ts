import { runPowerShell } from "../powershell.js";

interface EmptyRecycleBinResult {
  emptied: boolean;
  itemCount: number;
  sizeMB: number;
  summary: string;
  recommendations: string[];
}

export async function emptyRecycleBin(): Promise<EmptyRecycleBinResult> {
  // Get recycle bin stats before emptying
  const statsCommand = `$shell = New-Object -ComObject Shell.Application
$bin = $shell.Namespace(10)
$items = $bin.Items()
$count = $items.Count
$size = 0
foreach ($item in $items) {
  $size += $bin.GetDetailsOf($item, 2) -replace "[^0-9]",""
}
# Fallback: use .NET to get actual size
$actualSize = 0
try {
  $binPath = [System.IO.Path]::Combine($env:SystemDrive, '$Recycle.Bin')
  if (Test-Path $binPath) {
    $actualSize = (Get-ChildItem -Path $binPath -Recurse -Force -ErrorAction SilentlyContinue | Measure-Object -Property Length -Sum).Sum
  }
} catch {}

[PSCustomObject]@{
  Count = $count
  SizeMB = [math]::Round($actualSize / 1MB, 1)
}`;

  const statsResult = await runPowerShell(statsCommand, { timeout: 15000 });

  let itemCount = 0;
  let sizeMB = 0;

  if (statsResult.success && statsResult.data) {
    const stats = statsResult.data as Record<string, unknown>;
    itemCount = Number(stats.Count) || 0;
    sizeMB = Number(stats.SizeMB) || 0;
  }

  if (itemCount === 0 && sizeMB === 0) {
    return {
      emptied: false,
      itemCount: 0,
      sizeMB: 0,
      summary: "Recycle Bin is already empty — nothing to clear.",
      recommendations: ["Recycle Bin is clean. No action needed."],
    };
  }

  // Empty the recycle bin
  const emptyCommand = `Clear-RecycleBin -Force -ErrorAction Stop; Write-Output "emptied"`;
  const emptyResult = await runPowerShell(emptyCommand, { parseJson: false, timeout: 30000 });

  if (!emptyResult.success) {
    throw new Error(`Failed to empty Recycle Bin: ${emptyResult.error}`);
  }

  // Build recommendations
  const recommendations: string[] = [];

  if (sizeMB > 1024) {
    recommendations.push(
      `Freed ${(sizeMB / 1024).toFixed(1)}GB by emptying the Recycle Bin. Consider emptying more frequently.`
    );
  } else {
    recommendations.push(`Freed ${sizeMB}MB from ${itemCount} item(s).`);
  }

  recommendations.push(
    "Tip: Files are gone permanently after this. In the future, hold Shift+Delete to bypass the Recycle Bin entirely."
  );

  return {
    emptied: true,
    itemCount,
    sizeMB,
    summary: [
      `✓ Recycle Bin emptied`,
      `  Items removed: ${itemCount}`,
      `  Space freed: ${sizeMB > 1024 ? `${(sizeMB / 1024).toFixed(1)}GB` : `${sizeMB}MB`}`,
    ].join("\n"),
    recommendations,
  };
}
