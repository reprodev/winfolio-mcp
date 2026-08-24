import { runPowerShell } from "../powershell.js";

interface UpdateInfo {
  title: string;
  kb: string;
  date: string;
  status: string;
  type: string;
}

interface WindowsUpdatesResult {
  recentUpdates: UpdateInfo[];
  pendingCount: number;
  lastCheckDate: string | null;
  lastInstallDate: string | null;
  autoUpdateEnabled: boolean;
  summary: string;
  recommendations: string[];
}

export async function windowsUpdates(): Promise<WindowsUpdatesResult> {
  // Get recent update history
  const historyCommand = `Get-HotFix | Sort-Object InstalledOn -Descending -ErrorAction SilentlyContinue | Select-Object -First 15 | ForEach-Object {
    [PSCustomObject]@{
      Title = if($_.Description) { $_.Description } else { "Update" }
      KB = $_.HotFixID
      Date = if($_.InstalledOn) { $_.InstalledOn.ToString("yyyy-MM-dd") } else { "" }
      Status = "Installed"
      Type = if($_.Description -like "*Security*") { "Security" } else { "Update" }
    }
  }`;

  // Check Windows Update service status and auto-update setting
  const updateServiceCommand = `$wuService = Get-Service -Name wuauserv -ErrorAction SilentlyContinue
$auKey = Get-ItemProperty "HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\WindowsUpdate\\Auto Update" -ErrorAction SilentlyContinue
[PSCustomObject]@{
  ServiceStatus = if($wuService) { $wuService.Status.ToString() } else { "Unknown" }
  AutoUpdate = if($auKey.AUOptions -ge 3) { $true } else { $false }
}`;

  // Check for pending updates using the Windows Update COM object
  const pendingCommand = `try {
  $session = New-Object -ComObject Microsoft.Update.Session
  $searcher = $session.CreateUpdateSearcher()
  $results = $searcher.Search("IsInstalled=0 AND Type='Software'")
  [PSCustomObject]@{
    PendingCount = $results.Updates.Count
    LastCheck = (Get-ItemProperty "HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\WindowsUpdate\\Auto Update\\Results\\Detect" -ErrorAction SilentlyContinue).LastSuccessTime
  }
} catch {
  [PSCustomObject]@{
    PendingCount = -1
    LastCheck = $null
  }
}`;

  const [historyResult, serviceResult, pendingResult] = await Promise.all([
    runPowerShell(historyCommand, { timeout: 20000 }),
    runPowerShell(updateServiceCommand),
    runPowerShell(pendingCommand, { timeout: 30000 }),
  ]);

  // Parse history
  const recentUpdates: UpdateInfo[] = [];
  if (historyResult.success && historyResult.data) {
    const rawUpdates = Array.isArray(historyResult.data) ? historyResult.data : [historyResult.data];
    for (const u of rawUpdates) {
      const update = u as Record<string, unknown>;
      recentUpdates.push({
        title: String(update.Title || "Update"),
        kb: String(update.KB || ""),
        date: String(update.Date || ""),
        status: String(update.Status || "Unknown"),
        type: String(update.Type || "Update"),
      });
    }
  }

  // Parse service info
  let autoUpdateEnabled = true;
  if (serviceResult.success && serviceResult.data) {
    const svcInfo = serviceResult.data as Record<string, unknown>;
    autoUpdateEnabled = Boolean(svcInfo.AutoUpdate);
  }

  // Parse pending updates
  let pendingCount = 0;
  let lastCheckDate: string | null = null;
  if (pendingResult.success && pendingResult.data) {
    const pending = pendingResult.data as Record<string, unknown>;
    pendingCount = Number(pending.PendingCount) >= 0 ? Number(pending.PendingCount) : 0;
    lastCheckDate = pending.LastCheck ? String(pending.LastCheck) : null;
  }

  // Determine last install date from history
  const lastInstallDate = recentUpdates.length > 0 ? recentUpdates[0].date : null;

  // Build recommendations
  const recommendations: string[] = [];

  if (pendingCount > 0) {
    recommendations.push(
      `⚠️ ${pendingCount} update(s) pending installation. Run Windows Update to stay protected.`
    );
  }

  if (pendingCount > 10) {
    recommendations.push(
      "Many pending updates — system may be significantly behind. Schedule a maintenance window to install all updates."
    );
  }

  if (!autoUpdateEnabled) {
    recommendations.push(
      "⚠️ Automatic updates appear to be disabled. This leaves the system vulnerable. Consider re-enabling auto-updates."
    );
  }

  // Check if last update was too long ago
  if (lastInstallDate) {
    const lastDate = new Date(lastInstallDate);
    const daysSince = Math.floor((Date.now() - lastDate.getTime()) / (1000 * 60 * 60 * 24));
    if (daysSince > 30) {
      recommendations.push(
        `Last update was ${daysSince} days ago (${lastInstallDate}). System may be falling behind on security patches.`
      );
    }
  }

  // Check for security updates in recent history
  const securityUpdates = recentUpdates.filter((u) => u.type === "Security");
  if (securityUpdates.length > 0) {
    recommendations.push(
      `${securityUpdates.length} security update(s) in recent history — good, security patches are being applied.`
    );
  }

  if (recommendations.length === 0) {
    recommendations.push("Windows Update is healthy. System is up to date with no pending updates.");
  }

  // Build summary
  const summaryLines = [
    `Windows Update Status:`,
    `  Pending updates: ${pendingCount >= 0 ? pendingCount : "Unable to determine"}`,
    `  Auto-update: ${autoUpdateEnabled ? "Enabled" : "Disabled"}`,
    `  Last update installed: ${lastInstallDate || "Unknown"}`,
    `  Last check: ${lastCheckDate || "Unknown"}`,
    "",
    `Recent update history (${recentUpdates.length}):`,
    ...recentUpdates.slice(0, 10).map(
      (u) => `  - ${u.kb} (${u.date}): ${u.title}`
    ),
  ];

  if (recentUpdates.length > 10) {
    summaryLines.push(`  ... and ${recentUpdates.length - 10} more`);
  }

  return {
    recentUpdates,
    pendingCount,
    lastCheckDate,
    lastInstallDate,
    autoUpdateEnabled,
    summary: summaryLines.join("\n"),
    recommendations,
  };
}
