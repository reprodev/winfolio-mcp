import { runPowerShell } from "../powershell.js";

interface SystemError {
  time: string;
  source: string;
  eventId: number;
  message: string;
  category: string;
}

interface SystemErrorsResult {
  errors: SystemError[];
  totalCount: number;
  byCategory: { category: string; count: number }[];
  summary: string;
  recommendations: string[];
}

const ERROR_CATEGORIES: Record<string, string[]> = {
  "Disk/Storage": ["disk", "ntfs", "storage", "volmgr", "vhdmp", "iastor"],
  "Driver/Hardware": ["driver", "pnp", "acpi", "usb", "display", "ndis", "nvidia", "amd"],
  "Network": ["tcpip", "dns", "dhcp", "netbt", "network", "wlan", "vpn"],
  "Security": ["security", "audit", "credential", "kerberos", "ntlm", "sam"],
  "Application Crash": ["application error", "application hang", ".net runtime", "wer"],
  "Service Failure": ["service control manager", "service"],
  "Windows Update": ["windowsupdatefailure", "wuaueng", "windowsupdate"],
  "Memory": ["resource-exhaustion", "memory", "pool"],
};

function categorizeError(source: string, message: string): string {
  const lower = (source + " " + message).toLowerCase();
  for (const [category, keywords] of Object.entries(ERROR_CATEGORIES)) {
    if (keywords.some((k) => lower.includes(k))) return category;
  }
  return "Other";
}

export async function systemErrors(params?: { hours?: number }): Promise<SystemErrorsResult> {
  const { hours = 24 } = params || {};

  const command = `$start = (Get-Date).AddHours(-${hours})
Get-WinEvent -FilterHashtable @{LogName='System','Application'; Level=1,2; StartTime=$start} -MaxEvents 50 -ErrorAction SilentlyContinue | ForEach-Object {
  $msg = $_.Message
  if ($msg.Length -gt 200) { $msg = $msg.Substring(0, 200) + "..." }
  [PSCustomObject]@{
    Time = $_.TimeCreated.ToString("yyyy-MM-dd HH:mm:ss")
    Source = $_.ProviderName
    EventId = $_.Id
    Message = $msg
  }
}`;

  const result = await runPowerShell(command, { timeout: 15000 });
  if (!result.success) throw new Error(`Failed to get system errors: ${result.error}`);

  const rawErrors = Array.isArray(result.data) ? result.data : result.data ? [result.data] : [];

  const errors: SystemError[] = rawErrors.map((e: Record<string, unknown>) => {
    const source = String(e.Source || "");
    const message = String(e.Message || "");
    return {
      time: String(e.Time || ""),
      source,
      eventId: Number(e.EventId) || 0,
      message,
      category: categorizeError(source, message),
    };
  });

  // Group by category
  const catMap = new Map<string, number>();
  for (const err of errors) {
    catMap.set(err.category, (catMap.get(err.category) || 0) + 1);
  }
  const byCategory = [...catMap.entries()]
    .map(([category, count]) => ({ category, count }))
    .sort((a, b) => b.count - a.count);

  const recommendations: string[] = [];

  if (errors.length === 0) {
    recommendations.push(`No critical/error events in the last ${hours} hours. System is healthy.`);
  } else {
    for (const cat of byCategory.slice(0, 3)) {
      if (cat.count > 5) {
        recommendations.push(`⚠️ ${cat.count} ${cat.category} error(s) in ${hours}h — investigate this area.`);
      } else {
        recommendations.push(`${cat.count} ${cat.category} error(s) in ${hours}h.`);
      }
    }
  }

  if (errors.length >= 50) {
    recommendations.push(`⚠️ Hit the 50-event cap — there are likely more errors. System may be in a problematic state.`);
  }

  return {
    errors,
    totalCount: errors.length,
    byCategory,
    summary: [
      `System Errors (last ${hours}h): ${errors.length} event(s)`,
      "",
      "By category:",
      ...byCategory.map((c) => `  - ${c.category}: ${c.count}`),
      "",
      "Recent errors:",
      ...errors.slice(0, 10).map((e) => `  [${e.time}] ${e.source} (${e.eventId}): ${e.message.substring(0, 80)}`),
      errors.length > 10 ? `  ... and ${errors.length - 10} more` : "",
    ].filter(Boolean).join("\n"),
    recommendations,
  };
}
