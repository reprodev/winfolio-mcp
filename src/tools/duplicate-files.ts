import { runPowerShell } from "../powershell.js";

interface DuplicateGroup {
  hash: string;
  sizeMB: number;
  files: string[];
  wastedMB: number;
}

interface DuplicateFilesResult {
  groups: DuplicateGroup[];
  totalDuplicates: number;
  wastedGB: number;
  summary: string;
  recommendations: string[];
}

export async function duplicateFiles(params?: {
  path?: string;
  minSizeMB?: number;
}): Promise<DuplicateFilesResult> {
  const { path: scanPath, minSizeMB = 10 } = params || {};

  const targetPath = scanPath || "$env:USERPROFILE";

  // Strategy: group by size first (fast), then hash only same-size files (avoids hashing everything)
  const command = `$minBytes = ${minSizeMB * 1024 * 1024}

# Get files grouped by size (only sizes that appear more than once)
$files = Get-ChildItem -Path ${targetPath} -Recurse -File -Force -ErrorAction SilentlyContinue |
  Where-Object { $_.Length -gt $minBytes }

$sizeGroups = $files | Group-Object Length | Where-Object { $_.Count -gt 1 }

$duplicates = @()

foreach ($group in $sizeGroups | Select-Object -First 50) {
  # Hash files within same-size group
  $hashed = $group.Group | ForEach-Object {
    $hash = (Get-FileHash -Path $_.FullName -Algorithm MD5 -ErrorAction SilentlyContinue).Hash
    if ($hash) {
      [PSCustomObject]@{ Path = $_.FullName; Hash = $hash; SizeMB = [math]::Round($_.Length / 1MB, 1) }
    }
  }

  # Group by hash
  $hashGroups = $hashed | Group-Object Hash | Where-Object { $_.Count -gt 1 }

  foreach ($hg in $hashGroups) {
    $duplicates += [PSCustomObject]@{
      Hash = $hg.Name
      SizeMB = $hg.Group[0].SizeMB
      Files = @($hg.Group.Path)
      WastedMB = $hg.Group[0].SizeMB * ($hg.Count - 1)
    }
  }
}

$duplicates | Sort-Object WastedMB -Descending | Select-Object -First 15`;

  const result = await runPowerShell(command, { timeout: 120000 });

  if (!result.success) {
    throw new Error(`Failed to scan for duplicates: ${result.error}`);
  }

  const rawGroups = Array.isArray(result.data) ? result.data : result.data ? [result.data] : [];

  const groups: DuplicateGroup[] = rawGroups.map((g: Record<string, unknown>) => ({
    hash: String(g.Hash || ""),
    sizeMB: Number(g.SizeMB) || 0,
    files: Array.isArray(g.Files) ? g.Files.map(String) : g.Files ? [String(g.Files)] : [],
    wastedMB: Number(g.WastedMB) || 0,
  }));

  const totalDuplicates = groups.reduce((sum, g) => sum + g.files.length - 1, 0);
  const wastedGB = groups.reduce((sum, g) => sum + g.wastedMB, 0) / 1024;

  // Build recommendations
  const recommendations: string[] = [];

  if (groups.length === 0) {
    recommendations.push(`No duplicate files found over ${minSizeMB}MB. Storage looks clean.`);
  } else {
    recommendations.push(
      `${totalDuplicates} duplicate file(s) wasting ${wastedGB.toFixed(1)}GB. Review and delete extra copies.`
    );

    // Identify common duplicate patterns
    const inDownloads = groups.filter((g) =>
      g.files.some((f) => f.toLowerCase().includes("downloads"))
    );
    if (inDownloads.length > 0) {
      recommendations.push(
        `${inDownloads.length} duplicate group(s) involve Downloads folder — common from re-downloading files.`
      );
    }
  }

  if (wastedGB > 5) {
    recommendations.push(
      `Over 5GB wasted on duplicates. Consider using a deduplication tool for more thorough cleanup.`
    );
  }

  // Build summary
  const summaryLines = [
    `Duplicate Files (>${minSizeMB}MB): ${groups.length} group(s) | ${totalDuplicates} extra copies | ${wastedGB.toFixed(1)}GB wasted`,
    "",
  ];

  for (const group of groups.slice(0, 10)) {
    const size = group.sizeMB > 1024 ? `${(group.sizeMB / 1024).toFixed(1)}GB` : `${group.sizeMB}MB`;
    summaryLines.push(`  [${size} each, ${group.files.length} copies]:`);
    for (const file of group.files.slice(0, 3)) {
      const shortPath = file.length > 80 ? "..." + file.slice(-77) : file;
      summaryLines.push(`    - ${shortPath}`);
    }
    if (group.files.length > 3) {
      summaryLines.push(`    ... and ${group.files.length - 3} more`);
    }
  }

  if (groups.length > 10) {
    summaryLines.push(`  ... and ${groups.length - 10} more groups`);
  }

  return {
    groups,
    totalDuplicates,
    wastedGB,
    summary: summaryLines.join("\n"),
    recommendations,
  };
}
