import { runPowerShell } from "../powershell.js";

interface ServiceInfo {
  name: string;
  displayName: string;
  status: string;
  startType: string;
}

interface ServicesStatusResult {
  services: ServiceInfo[];
  counts: { running: number; stopped: number; disabled: number; total: number };
  summary: string;
  recommendations: string[];
}

// Important services that should generally be running
const CRITICAL_SERVICES: Record<string, string> = {
  "WinDefend": "Windows Defender Antivirus — your system may be unprotected",
  "wuauserv": "Windows Update — security patches won't be installed automatically",
  "mpssvc": "Windows Firewall — your network connections are unprotected",
  "EventLog": "Windows Event Log — system errors won't be recorded for diagnostics",
  "Dnscache": "DNS Client — name resolution may be slow or broken",
  "BITS": "Background Intelligent Transfer Service — Windows Update downloads rely on this",
  "W32Time": "Windows Time — system clock may drift, causing auth issues",
  "Dhcp": "DHCP Client — automatic IP addressing may not work",
  "SecurityHealthService": "Windows Security Center — security monitoring is disabled",
  "Winmgmt": "Windows Management Instrumentation — many system tools depend on this",
};

// Services that are commonly disabled and it's usually fine
const SAFE_TO_DISABLE: Record<string, string> = {
  "Fax": "Fax service — rarely needed on modern systems",
  "XblAuthManager": "Xbox Live Auth — only needed for Xbox/Game features",
  "XblGameSave": "Xbox Live Game Save — only needed for Xbox gaming",
  "XboxNetApiSvc": "Xbox Live Networking — only needed for Xbox features",
  "MapsBroker": "Downloaded Maps Manager — only needed for offline maps",
  "RetailDemo": "Retail Demo Service — only for store display PCs",
  "WMPNetworkSvc": "Windows Media Player Sharing — rarely used",
  "DiagTrack": "Connected User Experiences and Telemetry — disabling improves privacy",
};

export async function servicesStatus(params?: { filter?: string }): Promise<ServicesStatusResult> {
  const filter = params?.filter; // "running", "stopped", "disabled", or undefined for all

  let command: string;
  if (filter === "stopped") {
    command = `Get-Service | Where-Object { $_.Status -eq 'Stopped' } | Select-Object Name, DisplayName, Status, StartType | Sort-Object DisplayName | ForEach-Object { [PSCustomObject]@{ Name = $_.Name; DisplayName = $_.DisplayName; Status = $_.Status.ToString(); StartType = $_.StartType.ToString() } }`;
  } else if (filter === "running") {
    command = `Get-Service | Where-Object { $_.Status -eq 'Running' } | Select-Object Name, DisplayName, Status, StartType | Sort-Object DisplayName | ForEach-Object { [PSCustomObject]@{ Name = $_.Name; DisplayName = $_.DisplayName; Status = $_.Status.ToString(); StartType = $_.StartType.ToString() } }`;
  } else if (filter === "disabled") {
    command = `Get-Service | Where-Object { $_.StartType -eq 'Disabled' } | Select-Object Name, DisplayName, Status, StartType | Sort-Object DisplayName | ForEach-Object { [PSCustomObject]@{ Name = $_.Name; DisplayName = $_.DisplayName; Status = $_.Status.ToString(); StartType = $_.StartType.ToString() } }`;
  } else {
    // Get counts and important services only (full list is too large)
    command = `$all = Get-Service; $running = ($all | Where-Object { $_.Status -eq 'Running' }).Count; $stopped = ($all | Where-Object { $_.Status -eq 'Stopped' }).Count; $disabled = ($all | Where-Object { $_.StartType -eq 'Disabled' }).Count; $important = $all | Where-Object { $_.Name -in @('WinDefend','wuauserv','mpssvc','EventLog','Dnscache','BITS','W32Time','Dhcp','SecurityHealthService','Winmgmt','Spooler','AudioSrv','LanmanServer','Netlogon','Schedule','PlugPlay','Power','ProfSvc','RpcSs','SamSs') } | ForEach-Object { [PSCustomObject]@{ Name = $_.Name; DisplayName = $_.DisplayName; Status = $_.Status.ToString(); StartType = $_.StartType.ToString() } }; [PSCustomObject]@{ Running = $running; Stopped = $stopped; Disabled = $disabled; Total = $all.Count; Services = $important }`;
  }

  const result = await runPowerShell(command);

  if (!result.success) {
    throw new Error(`Failed to get services data: ${result.error}`);
  }

  let services: ServiceInfo[] = [];
  let counts = { running: 0, stopped: 0, disabled: 0, total: 0 };

  if (filter) {
    // Filtered mode returns array of services
    if (result.data) {
      const raw = Array.isArray(result.data) ? result.data : [result.data];
      services = raw.map((s: Record<string, unknown>) => ({
        name: String(s.Name || ""),
        displayName: String(s.DisplayName || ""),
        status: String(s.Status || "Unknown"),
        startType: String(s.StartType || "Unknown"),
      }));
    }
    counts = {
      running: services.filter((s) => s.status === "Running").length,
      stopped: services.filter((s) => s.status === "Stopped").length,
      disabled: services.filter((s) => s.startType === "Disabled").length,
      total: services.length,
    };
  } else {
    // Overview mode returns counts + important services
    const raw = result.data as Record<string, unknown>;
    counts = {
      running: Number(raw.Running) || 0,
      stopped: Number(raw.Stopped) || 0,
      disabled: Number(raw.Disabled) || 0,
      total: Number(raw.Total) || 0,
    };

    if (raw.Services) {
      const svcArr = Array.isArray(raw.Services) ? raw.Services : [raw.Services];
      services = svcArr.map((s: Record<string, unknown>) => ({
        name: String(s.Name || ""),
        displayName: String(s.DisplayName || ""),
        status: String(s.Status || "Unknown"),
        startType: String(s.StartType || "Unknown"),
      }));
    }
  }

  // Build recommendations
  const recommendations: string[] = [];

  // Check critical services
  for (const svc of services) {
    if (CRITICAL_SERVICES[svc.name] && svc.status !== "Running") {
      recommendations.push(
        `IMPORTANT: ${svc.displayName} (${svc.name}) is ${svc.status} — ${CRITICAL_SERVICES[svc.name]}. Start it with: Start-Service ${svc.name}`
      );
    }
  }

  // Check for unusually high number of disabled services
  if (counts.disabled > 30) {
    recommendations.push(
      `You have ${counts.disabled} disabled services. This is higher than normal — some may have been disabled by optimization tools. Verify critical services are running.`
    );
  }

  if (recommendations.length === 0) {
    recommendations.push("All critical services appear to be running normally.");
  }

  // Build summary
  const summaryLines = [
    `Service Status Summary:`,
    `  Running: ${counts.running}`,
    `  Stopped: ${counts.stopped}`,
    `  Disabled: ${counts.disabled}`,
    `  Total: ${counts.total}`,
    "",
    "Key Services:",
  ];

  for (const svc of services) {
    const icon = svc.status === "Running" ? "OK" : "!!";
    summaryLines.push(`  [${icon}] ${svc.displayName} — ${svc.status} (${svc.startType})`);
  }

  return {
    services,
    counts,
    summary: summaryLines.join("\n"),
    recommendations,
  };
}
