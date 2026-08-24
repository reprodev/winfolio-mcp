import { runPowerShell } from "../powershell.js";

interface InstalledApp {
  name: string;
  version: string;
  publisher: string;
  installDate: string;
  size: string;
}

interface InstalledSoftwareResult {
  apps: InstalledApp[];
  totalCount: number;
  summary: string;
  recommendations: string[];
}

export async function installedSoftware(params?: {
  search?: string;
  count?: number;
}): Promise<InstalledSoftwareResult> {
  const { search, count = 50 } = params || {};

  // Query both 64-bit and 32-bit uninstall registry keys
  const searchFilter = search
    ? `| Where-Object { $_.DisplayName -like "*${search}*" -or $_.Publisher -like "*${search}*" }`
    : "";

  const command = `$apps = @()
$paths = @(
  "HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*",
  "HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*",
  "HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*"
)

foreach ($path in $paths) {
  $items = Get-ItemProperty $path -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName }
  if ($items) { $apps += $items }
}

$apps | Sort-Object DisplayName -Unique ${searchFilter} | Select-Object -First ${count} | ForEach-Object {
  $sizeMB = if ($_.EstimatedSize) { [math]::Round($_.EstimatedSize / 1024, 1) } else { 0 }
  [PSCustomObject]@{
    Name = $_.DisplayName
    Version = if($_.DisplayVersion) { $_.DisplayVersion } else { "" }
    Publisher = if($_.Publisher) { $_.Publisher } else { "" }
    InstallDate = if($_.InstallDate) { $_.InstallDate } else { "" }
    SizeMB = $sizeMB
  }
}`;

  // Also get total count
  const countCommand = `$apps = @()
$paths = @(
  "HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*",
  "HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*",
  "HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*"
)
foreach ($path in $paths) {
  $items = Get-ItemProperty $path -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName }
  if ($items) { $apps += $items }
}
($apps | Sort-Object DisplayName -Unique).Count`;

  const [appResult, countResult] = await Promise.all([
    runPowerShell(command, { timeout: 30000 }),
    runPowerShell(countCommand, { parseJson: false, timeout: 15000 }),
  ]);

  if (!appResult.success) {
    throw new Error(`Failed to get installed software: ${appResult.error}`);
  }

  const rawApps = Array.isArray(appResult.data) ? appResult.data : appResult.data ? [appResult.data] : [];

  const apps: InstalledApp[] = rawApps.map((a: Record<string, unknown>) => ({
    name: String(a.Name || ""),
    version: String(a.Version || ""),
    publisher: String(a.Publisher || ""),
    installDate: formatInstallDate(String(a.InstallDate || "")),
    size: Number(a.SizeMB) > 0 ? `${a.SizeMB} MB` : "Unknown",
  }));

  const totalCount = countResult.success
    ? parseInt(String(countResult.data).trim(), 10) || apps.length
    : apps.length;

  // Build recommendations
  const recommendations: string[] = [];

  if (totalCount > 100) {
    recommendations.push(
      `${totalCount} programs installed. Consider uninstalling unused software to free disk space and reduce attack surface.`
    );
  }

  // Look for common bloatware patterns
  const bloatwarePatterns = ["toolbar", "ask ", "mcafee", "norton trial", "wild tangent", "candy crush"];
  const potentialBloatware = apps.filter((a) =>
    bloatwarePatterns.some((p) => a.name.toLowerCase().includes(p))
  );

  if (potentialBloatware.length > 0) {
    recommendations.push(
      `Potential bloatware detected: ${potentialBloatware.map((a) => a.name).join(", ")}. These can typically be safely uninstalled.`
    );
  }

  // Check for duplicate software (different versions of same app)
  const nameMap = new Map<string, InstalledApp[]>();
  for (const app of apps) {
    const base = app.name.replace(/\s*\d+(\.\d+)*\s*$/, "").trim();
    if (!nameMap.has(base)) nameMap.set(base, []);
    nameMap.get(base)!.push(app);
  }
  const duplicates = [...nameMap.entries()].filter(([, versions]) => versions.length > 1);
  if (duplicates.length > 0) {
    const dupeList = duplicates
      .slice(0, 3)
      .map(([name, versions]) => `${name} (${versions.length} versions)`)
      .join(", ");
    recommendations.push(`Multiple versions detected: ${dupeList}. Consider removing older versions.`);
  }

  if (recommendations.length === 0) {
    recommendations.push("Software inventory looks clean. No obvious issues detected.");
  }

  // Build summary
  const summaryLines = [
    search
      ? `Software matching "${search}": ${apps.length} result(s)`
      : `Installed software: ${totalCount} programs total (showing first ${Math.min(count, apps.length)})`,
    "",
    ...apps.slice(0, 20).map(
      (a) => `  - ${a.name} ${a.version ? `v${a.version}` : ""}${a.publisher ? ` (${a.publisher})` : ""}${a.size !== "Unknown" ? ` [${a.size}]` : ""}`
    ),
  ];

  if (apps.length > 20) {
    summaryLines.push(`  ... and ${apps.length - 20} more`);
  }

  return {
    apps,
    totalCount,
    summary: summaryLines.join("\n"),
    recommendations,
  };
}

function formatInstallDate(dateStr: string): string {
  if (!dateStr || dateStr.length !== 8) return dateStr;
  // Format from YYYYMMDD to YYYY-MM-DD
  return `${dateStr.substring(0, 4)}-${dateStr.substring(4, 6)}-${dateStr.substring(6, 8)}`;
}
