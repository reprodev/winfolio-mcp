import { runPowerShell } from "../powershell.js";

interface StartupService {
  name: string;
  displayName: string;
  startType: string;
  status: string;
  account: string;
  delayedStart: boolean;
  description: string;
}

interface StartupServicesResult {
  services: StartupService[];
  autoCount: number;
  delayedCount: number;
  failedCount: number;
  summary: string;
  recommendations: string[];
}

// Services that are commonly safe to disable/delay for faster boot
const OPTIONAL_SERVICES: Record<string, string> = {
  "DiagTrack": "Connected User Experiences — telemetry service, safe to disable",
  "SysMain": "Superfetch — pre-loads apps into RAM, can disable on SSD systems",
  "WSearch": "Windows Search indexer — disable if you don't use Windows search",
  "MapsBroker": "Downloaded Maps Manager — disable if you don't use offline maps",
  "RetailDemo": "Retail Demo Service — should be disabled on non-demo machines",
  "XblAuthManager": "Xbox Live Auth — disable if you don't use Xbox features",
  "XblGameSave": "Xbox Live Game Save — disable if you don't game on this PC",
  "TabletInputService": "Touch Keyboard — disable if no touchscreen",
  "Fax": "Fax service — rarely needed",
  "PrintNotify": "Printer Extensions — disable if no printers",
};

export async function startupServices(): Promise<StartupServicesResult> {
  const command = `Get-Service | Where-Object { $_.StartType -eq 'Automatic' -or $_.StartType -eq 'Boot' -or $_.StartType -eq 'System' } | ForEach-Object {
  $regKey = "HKLM:\\SYSTEM\\CurrentControlSet\\Services\\$($_.ServiceName)"
  $delayed = (Get-ItemProperty $regKey -Name DelayedAutostart -ErrorAction SilentlyContinue).DelayedAutostart
  $desc = (Get-ItemProperty $regKey -Name Description -ErrorAction SilentlyContinue).Description
  $account = (Get-ItemProperty $regKey -Name ObjectName -ErrorAction SilentlyContinue).ObjectName

  [PSCustomObject]@{
    Name = $_.ServiceName
    DisplayName = $_.DisplayName
    StartType = $_.StartType.ToString()
    Status = $_.Status.ToString()
    Account = if($account) { $account } else { "LocalSystem" }
    DelayedStart = ($delayed -eq 1)
    Description = if($desc -and $desc.Length -gt 100) { $desc.Substring(0, 100) + "..." } else { $desc }
  }
} | Sort-Object @{Expression={$_.Status -ne 'Running'}; Descending=$false}, DisplayName`;

  const result = await runPowerShell(command, { timeout: 20000 });
  if (!result.success) throw new Error(`Failed to get startup services: ${result.error}`);

  const rawServices = Array.isArray(result.data) ? result.data : result.data ? [result.data] : [];

  const services: StartupService[] = rawServices.map((s: Record<string, unknown>) => ({
    name: String(s.Name || ""),
    displayName: String(s.DisplayName || ""),
    startType: String(s.StartType || ""),
    status: String(s.Status || ""),
    account: String(s.Account || ""),
    delayedStart: Boolean(s.DelayedStart),
    description: String(s.Description || ""),
  }));

  const autoCount = services.filter((s) => s.startType === "Automatic" && !s.delayedStart).length;
  const delayedCount = services.filter((s) => s.delayedStart).length;
  const failedCount = services.filter((s) => s.status === "Stopped" && s.startType === "Automatic" && !s.delayedStart).length;

  const recommendations: string[] = [];

  if (failedCount > 0) {
    const failed = services.filter((s) => s.status === "Stopped" && s.startType === "Automatic" && !s.delayedStart);
    recommendations.push(`⚠️ ${failedCount} auto-start service(s) are stopped: ${failed.slice(0, 3).map((s) => s.displayName).join(", ")}${failedCount > 3 ? "..." : ""}`);
  }

  // Check for optional services that could be disabled
  const optionalRunning = services.filter((s) => OPTIONAL_SERVICES[s.name] && s.status === "Running");
  if (optionalRunning.length > 3) {
    recommendations.push(`${optionalRunning.length} optional services running at boot. Candidates to disable for faster boot:`);
    for (const s of optionalRunning.slice(0, 4)) {
      recommendations.push(`  - ${s.displayName}: ${OPTIONAL_SERVICES[s.name]}`);
    }
  }

  if (autoCount > 60) {
    recommendations.push(`${autoCount} services set to auto-start — higher than typical. Review for unnecessary services.`);
  }

  if (recommendations.length === 0) {
    recommendations.push("Startup service configuration looks reasonable.");
  }

  return {
    services,
    autoCount,
    delayedCount,
    failedCount,
    summary: [
      `Startup Services: ${autoCount} auto-start | ${delayedCount} delayed | ${failedCount} failed`,
      `Total auto-start services: ${services.length}`,
      "",
      "Failed (should be running):",
      ...services.filter((s) => s.status === "Stopped" && s.startType === "Automatic" && !s.delayedStart).slice(0, 5).map((s) => `  🔴 ${s.displayName} (${s.name})`),
      "",
      "Running (auto-start, first 15):",
      ...services.filter((s) => s.status === "Running").slice(0, 15).map((s) => {
        const flag = OPTIONAL_SERVICES[s.name] ? " [optional]" : "";
        return `  ✓ ${s.displayName}${s.delayedStart ? " (delayed)" : ""}${flag}`;
      }),
      services.length > 20 ? `  ... and ${services.length - 20} more` : "",
    ].filter(Boolean).join("\n"),
    recommendations,
  };
}
