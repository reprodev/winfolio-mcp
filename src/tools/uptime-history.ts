import { runPowerShell } from "../powershell.js";

interface BootEvent {
  time: string;
  type: "startup" | "shutdown" | "unexpected_shutdown" | "sleep" | "wake";
  source: string;
}

interface UptimeHistoryResult {
  currentUptimeDays: number;
  currentUptimeHours: number;
  bootEvents: BootEvent[];
  unexpectedShutdowns: number;
  totalBoots: number;
  stabilityScore: number;
  summary: string;
  recommendations: string[];
}

export async function uptimeHistory(params?: {
  days?: number;
}): Promise<UptimeHistoryResult> {
  const { days = 30 } = params || {};

  // Get current uptime
  const uptimeCommand = `$boot = (Get-CimInstance -ClassName Win32_OperatingSystem).LastBootUpTime
$uptime = (Get-Date) - $boot
[PSCustomObject]@{
  Days = [math]::Floor($uptime.TotalDays)
  Hours = [math]::Round($uptime.TotalHours, 1)
  LastBoot = $boot.ToString("yyyy-MM-dd HH:mm:ss")
}`;

  // Get boot/shutdown events from System log
  // Event IDs:
  //   6005 = Event Log Service started (system boot)
  //   6006 = Event Log Service stopped (clean shutdown)
  //   6008 = Unexpected shutdown (the previous system shutdown was unexpected)
  //   1 (Kernel-Power) = Sleep/wake transitions
  const eventsCommand = `$startDate = (Get-Date).AddDays(-${days})
$events = @()

# Boot events (Event Log started)
Get-WinEvent -FilterHashtable @{LogName='System'; ProviderName='EventLog'; Id=6005; StartTime=$startDate} -ErrorAction SilentlyContinue | ForEach-Object {
  $events += [PSCustomObject]@{
    Time = $_.TimeCreated.ToString("yyyy-MM-dd HH:mm:ss")
    Type = "startup"
    Source = "EventLog"
  }
}

# Clean shutdown events
Get-WinEvent -FilterHashtable @{LogName='System'; ProviderName='EventLog'; Id=6006; StartTime=$startDate} -ErrorAction SilentlyContinue | ForEach-Object {
  $events += [PSCustomObject]@{
    Time = $_.TimeCreated.ToString("yyyy-MM-dd HH:mm:ss")
    Type = "shutdown"
    Source = "EventLog"
  }
}

# Unexpected shutdowns
Get-WinEvent -FilterHashtable @{LogName='System'; ProviderName='EventLog'; Id=6008; StartTime=$startDate} -ErrorAction SilentlyContinue | ForEach-Object {
  $events += [PSCustomObject]@{
    Time = $_.TimeCreated.ToString("yyyy-MM-dd HH:mm:ss")
    Type = "unexpected_shutdown"
    Source = "EventLog"
  }
}

# Sleep/Wake events (Kernel-Power source, Event ID 42 = sleep, 107 = wake from timer, 507 = connected standby)
Get-WinEvent -FilterHashtable @{LogName='System'; ProviderName='Microsoft-Windows-Kernel-Power'; Id=42; StartTime=$startDate} -MaxEvents 20 -ErrorAction SilentlyContinue | ForEach-Object {
  $events += [PSCustomObject]@{
    Time = $_.TimeCreated.ToString("yyyy-MM-dd HH:mm:ss")
    Type = "sleep"
    Source = "Kernel-Power"
  }
}

Get-WinEvent -FilterHashtable @{LogName='System'; ProviderName='Microsoft-Windows-Kernel-Power'; Id=107; StartTime=$startDate} -MaxEvents 20 -ErrorAction SilentlyContinue | ForEach-Object {
  $events += [PSCustomObject]@{
    Time = $_.TimeCreated.ToString("yyyy-MM-dd HH:mm:ss")
    Type = "wake"
    Source = "Kernel-Power"
  }
}

$events | Sort-Object Time -Descending | Select-Object -First 50`;

  const [uptimeResult, eventsResult] = await Promise.all([
    runPowerShell(uptimeCommand),
    runPowerShell(eventsCommand, { timeout: 30000 }),
  ]);

  if (!uptimeResult.success) {
    throw new Error(`Failed to get uptime info: ${uptimeResult.error}`);
  }

  const uptimeData = uptimeResult.data as Record<string, unknown>;
  const currentUptimeDays = Number(uptimeData.Days) || 0;
  const currentUptimeHours = Number(uptimeData.Hours) || 0;

  // Parse boot events
  const bootEvents: BootEvent[] = [];
  if (eventsResult.success && eventsResult.data) {
    const rawEvents = Array.isArray(eventsResult.data) ? eventsResult.data : [eventsResult.data];
    for (const e of rawEvents) {
      const event = e as Record<string, unknown>;
      if (event.Time) {
        bootEvents.push({
          time: String(event.Time),
          type: String(event.Type) as BootEvent["type"],
          source: String(event.Source || ""),
        });
      }
    }
  }

  const unexpectedShutdowns = bootEvents.filter((e) => e.type === "unexpected_shutdown").length;
  const totalBoots = bootEvents.filter((e) => e.type === "startup").length;

  // Calculate stability score (100 = perfect, penalize for unexpected shutdowns)
  let stabilityScore = 100;
  if (totalBoots > 0) {
    const crashRatio = unexpectedShutdowns / totalBoots;
    stabilityScore = Math.max(0, Math.round(100 - crashRatio * 100));
  }
  if (unexpectedShutdowns > 5) {
    stabilityScore = Math.min(stabilityScore, 50);
  }

  // Build recommendations
  const recommendations: string[] = [];

  if (unexpectedShutdowns > 0) {
    recommendations.push(
      `⚠️ ${unexpectedShutdowns} unexpected shutdown(s) in the last ${days} days. ` +
        `Check for power issues, overheating, or driver crashes.`
    );
  }

  if (unexpectedShutdowns > 3) {
    recommendations.push(
      "Multiple crashes detected. Run 'sfc /scannow' to check system file integrity and check Event Viewer for BSOD details (BugCheck events)."
    );
  }

  if (currentUptimeDays > 30) {
    recommendations.push(
      `System has been running for ${currentUptimeDays} days without a reboot. ` +
        `Consider rebooting to apply pending updates and clear memory leaks.`
    );
  }

  if (currentUptimeDays > 7 && currentUptimeDays <= 30) {
    recommendations.push(
      `Uptime: ${currentUptimeDays} days. Weekly reboots help apply updates and keep the system fresh.`
    );
  }

  if (stabilityScore === 100 && unexpectedShutdowns === 0) {
    recommendations.push(`System stability is excellent — no unexpected shutdowns in ${days} days.`);
  }

  if (recommendations.length === 0) {
    recommendations.push("System uptime and stability look healthy.");
  }

  // Build summary
  const summaryLines = [
    `Current uptime: ${currentUptimeDays} days, ${(currentUptimeHours % 24).toFixed(1)} hours`,
    `Stability score: ${stabilityScore}/100`,
    `Last ${days} days: ${totalBoots} boot(s), ${unexpectedShutdowns} unexpected shutdown(s)`,
    "",
    "Recent events:",
    ...bootEvents.slice(0, 15).map((e) => {
      const icon =
        e.type === "unexpected_shutdown" ? "🔴" :
        e.type === "startup" ? "🟢" :
        e.type === "shutdown" ? "⚪" :
        e.type === "sleep" ? "💤" : "☀️";
      return `  ${icon} ${e.time} — ${e.type.replace(/_/g, " ")}`;
    }),
  ];

  if (bootEvents.length > 15) {
    summaryLines.push(`  ... and ${bootEvents.length - 15} more events`);
  }

  return {
    currentUptimeDays,
    currentUptimeHours,
    bootEvents,
    unexpectedShutdowns,
    totalBoots,
    stabilityScore,
    summary: summaryLines.join("\n"),
    recommendations,
  };
}
