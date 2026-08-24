import { runPowerShell } from "../powershell.js";

interface EventEntry {
  source: string;
  level: string;
  message: string;
  timeCreated: string;
  eventId: number;
  count: number;
}

interface EventLogResult {
  events: EventEntry[];
  summary: string;
  recommendations: string[];
}

// Plain-English explanations for common error sources
const SOURCE_EXPLANATIONS: Record<string, string> = {
  "Application Error": "An application crashed unexpectedly. Check if the app needs updating or reinstalling.",
  "Windows Error Reporting": "Windows captured a crash dump. Usually follows an Application Error.",
  ".NET Runtime": "A .NET application encountered an unhandled exception. The app may need updating.",
  "Service Control Manager": "A Windows service failed to start or crashed. May affect system functionality.",
  "DCOM": "A COM component communication failed. Often harmless but can indicate permission issues.",
  "DistributedCOM": "Same as DCOM — inter-process communication failure. Usually safe to ignore unless frequent.",
  "Disk": "A disk I/O error occurred. If repeated, this could indicate drive failure — back up data immediately.",
  "NTFS": "File system error detected. Run 'chkdsk' to check disk integrity.",
  "Kernel-Power": "Unexpected shutdown or power event. Could be a power supply issue, overheating, or forced restart.",
  "BugCheck": "A blue screen (BSOD) occurred. Check for driver updates or hardware issues.",
  "Schannel": "An SSL/TLS error occurred. Usually caused by certificate issues or outdated security protocols.",
  "ESENT": "Database engine error (used by Windows Search, Edge, etc.). Usually resolves after restart.",
  "VSS": "Volume Shadow Copy failed. Backups may not be working correctly.",
  "Perflib": "Performance counter library error. Usually harmless, can be ignored.",
  "SideBySide": "Application dependency conflict. An app can't find a required DLL version.",
  "MsiInstaller": "An MSI installation failed or had warnings. Check if a recent install completed properly.",
  "SecurityCenter": "Windows Security detected a configuration change. Verify your antivirus is active.",
  "Wininit": "Windows initialization error on boot. If recurring, system files may be corrupted.",
  "Hyper-V-VmSwitch": "Virtual network switch error. May affect WSL or VM networking.",
};

export async function eventLogErrors(params?: { hours?: number; logName?: string }): Promise<EventLogResult> {
  const hours = params?.hours || 24;
  const logName = params?.logName || "System,Application";

  const logNames = logName.split(",").map((l) => `'${l.trim()}'`).join(",");

  const command = `$startTime = (Get-Date).AddHours(-${hours})
$events = Get-WinEvent -FilterHashtable @{ LogName = ${logNames}; Level = 1,2,3; StartTime = $startTime } -MaxEvents 200 -ErrorAction SilentlyContinue
if ($events) { $grouped = $events | Group-Object ProviderName | Sort-Object Count -Descending | Select-Object -First 15; $grouped | ForEach-Object { $latest = $_.Group | Sort-Object TimeCreated -Descending | Select-Object -First 1; [PSCustomObject]@{ Source = $_.Name; Level = $latest.LevelDisplayName; Message = ($latest.Message -replace '[\\r\\n]+',' ').Substring(0, [Math]::Min(200, ($latest.Message -replace '[\\r\\n]+',' ').Length)); TimeCreated = $latest.TimeCreated.ToString('yyyy-MM-dd HH:mm:ss'); EventId = $latest.Id; Count = $_.Count } } } else { [PSCustomObject]@{ Source = 'None'; Level = 'Info'; Message = 'No errors or warnings found'; TimeCreated = ''; EventId = 0; Count = 0 } }`;

  const result = await runPowerShell(command, { timeout: 20000 });

  if (!result.success) {
    throw new Error(`Failed to get event log data: ${result.error}`);
  }

  let events: EventEntry[] = [];
  if (result.data) {
    const raw = Array.isArray(result.data) ? result.data : [result.data];
    events = raw
      .filter((e: Record<string, unknown>) => e.Source !== "None")
      .map((e: Record<string, unknown>) => ({
        source: String(e.Source || "Unknown"),
        level: String(e.Level || "Error"),
        message: String(e.Message || "").trim(),
        timeCreated: String(e.TimeCreated || ""),
        eventId: Number(e.EventId) || 0,
        count: Number(e.Count) || 0,
      }));
  }

  // Build recommendations
  const recommendations: string[] = [];

  if (events.length === 0) {
    recommendations.push(`No errors or warnings found in the last ${hours} hours. Your system is running cleanly.`);
  } else {
    const totalErrors = events.reduce((sum, e) => sum + e.count, 0);

    if (totalErrors > 50) {
      recommendations.push(
        `${totalErrors} error/warning events in the last ${hours}h is higher than normal. Investigate the top sources below.`
      );
    }

    for (const event of events.slice(0, 5)) {
      const explanation = SOURCE_EXPLANATIONS[event.source];
      if (explanation) {
        recommendations.push(`${event.source} (${event.count} events): ${explanation}`);
      } else if (event.count >= 10) {
        recommendations.push(
          `${event.source} generated ${event.count} events in ${hours}h. Investigate if this is causing issues.`
        );
      }
    }

    // Special cases
    const diskErrors = events.find((e) => e.source === "Disk" || e.source === "NTFS");
    if (diskErrors && diskErrors.count >= 3) {
      recommendations.push(
        "URGENT: Multiple disk/NTFS errors detected. Back up important data and run 'chkdsk /f' from an elevated command prompt."
      );
    }

    const kernelPower = events.find((e) => e.source === "Kernel-Power");
    if (kernelPower) {
      recommendations.push(
        "Unexpected shutdown/power event detected. Check power supply, overheating, or if Windows forced a restart for updates."
      );
    }
  }

  if (recommendations.length === 0) {
    recommendations.push("Some errors present but none appear critical. Monitor if issues persist.");
  }

  // Build summary
  const summaryLines: string[] = [];
  if (events.length === 0) {
    summaryLines.push(`No errors or warnings in the last ${hours} hours. System is healthy.`);
  } else {
    const totalErrors = events.reduce((sum, e) => sum + e.count, 0);
    summaryLines.push(`Found ${totalErrors} error/warning events from ${events.length} sources in the last ${hours}h:`);
    summaryLines.push("");

    for (const event of events) {
      const levelIcon = event.level === "Error" || event.level === "Critical" ? "!!" : "??";
      summaryLines.push(`  [${levelIcon}] ${event.source} — ${event.count} events (latest: ${event.timeCreated})`);
      summaryLines.push(`       ${event.message.substring(0, 120)}${event.message.length > 120 ? "..." : ""}`);
    }
  }

  return {
    events,
    summary: summaryLines.join("\n"),
    recommendations,
  };
}
