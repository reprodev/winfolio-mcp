import { runPowerShell } from "../powershell.js";

interface DefenderInfo {
  realTimeProtection: boolean;
  behaviorMonitoring: boolean;
  antiSpyware: boolean;
  antiVirus: boolean;
  definitionAge: number;
  lastScan: string;
  lastScanType: string;
  engineVersion: string;
  definitionVersion: string;
}

interface ThreatInfo {
  name: string;
  severity: string;
  status: string;
  detectedTime: string;
}

interface DefenderStatusResult {
  active: boolean;
  defender: DefenderInfo | null;
  recentThreats: ThreatInfo[];
  summary: string;
  recommendations: string[];
}

export async function defenderStatus(): Promise<DefenderStatusResult> {
  // Get Defender status
  const statusCommand = `try {
  $status = Get-MpComputerStatus -ErrorAction Stop
  $prefs = Get-MpPreference -ErrorAction Stop

  [PSCustomObject]@{
    Active = $true
    RealTimeProtection = $status.RealTimeProtectionEnabled
    BehaviorMonitoring = $status.BehaviorMonitorEnabled
    AntiSpyware = $status.AntispywareEnabled
    AntiVirus = $status.AntivirusEnabled
    DefinitionAge = $status.AntivirusSignatureAge
    LastScan = if($status.FullScanEndTime.Year -gt 2000) { $status.FullScanEndTime.ToString("yyyy-MM-dd HH:mm") } elseif($status.QuickScanEndTime.Year -gt 2000) { $status.QuickScanEndTime.ToString("yyyy-MM-dd HH:mm") } else { "Never" }
    LastScanType = if($status.FullScanEndTime -gt $status.QuickScanEndTime) { "Full" } else { "Quick" }
    EngineVersion = $status.AMEngineVersion
    DefinitionVersion = $status.AntivirusSignatureVersion
  }
} catch {
  [PSCustomObject]@{
    Active = $false
    RealTimeProtection = $false
    BehaviorMonitoring = $false
    AntiSpyware = $false
    AntiVirus = $false
    DefinitionAge = -1
    LastScan = "N/A"
    LastScanType = "N/A"
    EngineVersion = ""
    DefinitionVersion = ""
  }
}`;

  // Get recent threat detections
  const threatsCommand = `try {
  Get-MpThreatDetection -ErrorAction Stop | Sort-Object InitialDetectionTime -Descending | Select-Object -First 10 | ForEach-Object {
    $threat = Get-MpThreat -ThreatID $_.ThreatID -ErrorAction SilentlyContinue
    [PSCustomObject]@{
      Name = if($threat) { $threat.ThreatName } else { "Unknown" }
      Severity = switch([int]$_.ThreatStatusID) { 1 { "Low" }; 2 { "Moderate" }; 4 { "High" }; 5 { "Severe" }; default { "Unknown" } }
      Status = switch([int]$_.CurrentThreatExecutionStatusID) { 0 { "Unknown" }; 1 { "Blocked" }; 2 { "Allowed" }; 3 { "Executing" }; default { "Resolved" } }
      DetectedTime = $_.InitialDetectionTime.ToString("yyyy-MM-dd HH:mm")
    }
  }
} catch { @() }`;

  const [statusResult, threatsResult] = await Promise.all([
    runPowerShell(statusCommand, { timeout: 15000 }),
    runPowerShell(threatsCommand, { timeout: 15000 }),
  ]);

  if (!statusResult.success) {
    throw new Error(`Failed to get Defender status: ${statusResult.error}`);
  }

  const data = statusResult.data as Record<string, unknown>;
  const active = Boolean(data.Active);

  let defender: DefenderInfo | null = null;
  if (active) {
    defender = {
      realTimeProtection: Boolean(data.RealTimeProtection),
      behaviorMonitoring: Boolean(data.BehaviorMonitoring),
      antiSpyware: Boolean(data.AntiSpyware),
      antiVirus: Boolean(data.AntiVirus),
      definitionAge: Number(data.DefinitionAge) || 0,
      lastScan: String(data.LastScan || "Never"),
      lastScanType: String(data.LastScanType || "None"),
      engineVersion: String(data.EngineVersion || ""),
      definitionVersion: String(data.DefinitionVersion || ""),
    };
  }

  // Parse threats
  const recentThreats: ThreatInfo[] = [];
  if (threatsResult.success && threatsResult.data) {
    const rawThreats = Array.isArray(threatsResult.data) ? threatsResult.data : [threatsResult.data];
    for (const t of rawThreats) {
      const threat = t as Record<string, unknown>;
      if (threat.Name) {
        recentThreats.push({
          name: String(threat.Name),
          severity: String(threat.Severity || "Unknown"),
          status: String(threat.Status || "Unknown"),
          detectedTime: String(threat.DetectedTime || ""),
        });
      }
    }
  }

  // Build recommendations
  const recommendations: string[] = [];

  if (!active) {
    recommendations.push(
      "🔴 Windows Defender is not active. A third-party AV may be installed, or Defender is disabled. Verify antivirus protection."
    );
    return {
      active: false,
      defender: null,
      recentThreats: [],
      summary: "Windows Defender: Not active (may be replaced by third-party AV).",
      recommendations,
    };
  }

  if (!defender!.realTimeProtection) {
    recommendations.push("🔴 Real-time protection is DISABLED. System is vulnerable to threats. Re-enable immediately.");
  }

  if (!defender!.antiVirus) {
    recommendations.push("🔴 Antivirus component is disabled.");
  }

  if (defender!.definitionAge > 7) {
    recommendations.push(
      `⚠️ Virus definitions are ${defender!.definitionAge} days old. Run Windows Update to get latest definitions.`
    );
  } else if (defender!.definitionAge > 3) {
    recommendations.push(
      `Virus definitions are ${defender!.definitionAge} days old. Consider updating soon.`
    );
  }

  if (defender!.lastScan === "Never") {
    recommendations.push("⚠️ No scan has ever been run. Schedule a quick scan.");
  }

  if (recentThreats.length > 0) {
    const severe = recentThreats.filter((t) => t.severity === "High" || t.severity === "Severe");
    if (severe.length > 0) {
      recommendations.push(
        `🔴 ${severe.length} high/severe threat(s) detected recently: ${severe.map((t) => t.name).join(", ")}`
      );
    } else {
      recommendations.push(
        `${recentThreats.length} threat(s) detected recently — all appear to be handled.`
      );
    }
  }

  if (recommendations.length === 0) {
    recommendations.push("Windows Defender is fully active and up to date. No issues detected.");
  }

  // Build summary
  const summaryLines = [
    `Windows Defender: ${active ? "Active" : "Inactive"}`,
  ];

  if (defender) {
    summaryLines.push(
      `  Real-time protection: ${defender.realTimeProtection ? "✓ Enabled" : "🔴 DISABLED"}`,
      `  Behavior monitoring: ${defender.behaviorMonitoring ? "✓" : "○"}`,
      `  Antivirus: ${defender.antiVirus ? "✓" : "🔴"} | Antispyware: ${defender.antiSpyware ? "✓" : "🔴"}`,
      `  Definitions: v${defender.definitionVersion} (${defender.definitionAge} day(s) old)`,
      `  Engine: v${defender.engineVersion}`,
      `  Last scan: ${defender.lastScan} (${defender.lastScanType})`,
    );
  }

  if (recentThreats.length > 0) {
    summaryLines.push("", "Recent threats:");
    for (const t of recentThreats.slice(0, 5)) {
      summaryLines.push(`  - ${t.name} [${t.severity}] — ${t.status} (${t.detectedTime})`);
    }
  }

  return {
    active,
    defender,
    recentThreats,
    summary: summaryLines.join("\n"),
    recommendations,
  };
}
