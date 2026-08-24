import { runPowerShell } from "../powershell.js";

interface BootPhase {
  phase: string;
  durationSeconds: number;
  status: "normal" | "slow" | "very_slow";
}

interface SlowBootItem {
  name: string;
  type: string;
  durationMs: number;
  degradation: string;
}

interface SlowBootAnalysisResult {
  totalBootSeconds: number;
  phases: BootPhase[];
  slowItems: SlowBootItem[];
  summary: string;
  recommendations: string[];
}

export async function slowBootAnalysis(): Promise<SlowBootAnalysisResult> {
  // Get boot performance data from Event Viewer (Diagnostics-Performance log)
  // Event ID 100 = Boot performance summary
  // Event IDs 101-110 = Individual slow boot items
  const command = `$bootEvent = Get-WinEvent -FilterHashtable @{LogName='Microsoft-Windows-Diagnostics-Performance/Operational'; Id=100} -MaxEvents 1 -ErrorAction SilentlyContinue

$totalBoot = 0
$phases = @()

if ($bootEvent) {
  $xml = [xml]$bootEvent.ToXml()
  $data = @{}
  $xml.Event.EventData.Data | ForEach-Object { $data[$_.Name] = $_.'#text' }

  $totalBoot = [math]::Round([int]$data.BootTime / 1000, 1)
  $mainPath = [math]::Round([int]$data.MainPathBootTime / 1000, 1)
  $bootPostBoot = [math]::Round([int]$data.BootPostBootTime / 1000, 1)

  $phases += [PSCustomObject]@{ Phase = "Main Boot"; DurationSeconds = $mainPath; Status = if($mainPath -gt 60) { "very_slow" } elseif($mainPath -gt 30) { "slow" } else { "normal" } }
  $phases += [PSCustomObject]@{ Phase = "Post-Boot (Desktop Responsive)"; DurationSeconds = $bootPostBoot; Status = if($bootPostBoot -gt 120) { "very_slow" } elseif($bootPostBoot -gt 60) { "slow" } else { "normal" } }
}

# Get individual slow items (Event IDs 101-110)
$slowItems = @()
Get-WinEvent -FilterHashtable @{LogName='Microsoft-Windows-Diagnostics-Performance/Operational'; Id=101,102,103,104,105,106,107,108,109,110} -MaxEvents 20 -ErrorAction SilentlyContinue | ForEach-Object {
  $xml = [xml]$_.ToXml()
  $itemData = @{}
  $xml.Event.EventData.Data | ForEach-Object { $itemData[$_.Name] = $_.'#text' }

  $typeMap = @{ 101="App"; 102="Service"; 103="Driver"; 104="App"; 105="Service"; 106="Driver"; 107="Background Optimization"; 108="Slow Device" }
  $eventType = $typeMap[[int]$_.Id]
  if (-not $eventType) { $eventType = "Other" }

  $name = $itemData.Name
  if (-not $name) { $name = $itemData.FileName }
  if (-not $name) { $name = "Unknown" }

  $duration = [int]$itemData.TotalTime
  $degradation = $itemData.DegradationTime

  if ($name -and $duration -gt 0) {
    $slowItems += [PSCustomObject]@{
      Name = $name
      Type = $eventType
      DurationMs = $duration
      Degradation = if($degradation) { $degradation.ToString() + "ms" } else { "" }
    }
  }
}

[PSCustomObject]@{
  TotalBootSeconds = $totalBoot
  Phases = $phases
  SlowItems = $slowItems | Sort-Object DurationMs -Descending | Select-Object -First 15
}`;

  const result = await runPowerShell(command, { timeout: 15000 });

  if (!result.success) {
    throw new Error(`Failed to analyze boot performance: ${result.error}`);
  }

  const data = result.data as Record<string, unknown>;
  const totalBootSeconds = Number(data.TotalBootSeconds) || 0;

  const rawPhases = Array.isArray(data.Phases) ? data.Phases : data.Phases ? [data.Phases] : [];
  const phases: BootPhase[] = rawPhases.map((p: Record<string, unknown>) => ({
    phase: String(p.Phase || ""),
    durationSeconds: Number(p.DurationSeconds) || 0,
    status: String(p.Status || "normal") as BootPhase["status"],
  }));

  const rawItems = Array.isArray(data.SlowItems) ? data.SlowItems : data.SlowItems ? [data.SlowItems] : [];
  const slowItems: SlowBootItem[] = rawItems.map((i: Record<string, unknown>) => ({
    name: String(i.Name || ""),
    type: String(i.Type || ""),
    durationMs: Number(i.DurationMs) || 0,
    degradation: String(i.Degradation || ""),
  }));

  // Build recommendations
  const recommendations: string[] = [];

  if (totalBootSeconds === 0) {
    recommendations.push("Boot performance data not available. This log may be disabled or the system hasn't been rebooted recently.");
    return {
      totalBootSeconds: 0,
      phases: [],
      slowItems: [],
      summary: "Boot performance data not available (Diagnostics-Performance log may be disabled).",
      recommendations,
    };
  }

  if (totalBootSeconds > 120) {
    recommendations.push(`🔴 Boot time is ${totalBootSeconds}s — very slow. Investigate startup items and drivers below.`);
  } else if (totalBootSeconds > 60) {
    recommendations.push(`⚠️ Boot time is ${totalBootSeconds}s — slower than ideal. Consider disabling unnecessary startup items.`);
  } else {
    recommendations.push(`Boot time of ${totalBootSeconds}s is reasonable.`);
  }

  // Recommend based on slow items
  const slowServices = slowItems.filter((i) => i.type === "Service" && i.durationMs > 5000);
  if (slowServices.length > 0) {
    recommendations.push(
      `Slow services at boot: ${slowServices.map((s) => `${s.name} (${(s.durationMs / 1000).toFixed(1)}s)`).join(", ")}`
    );
  }

  const slowApps = slowItems.filter((i) => i.type === "App" && i.durationMs > 5000);
  if (slowApps.length > 0) {
    recommendations.push(
      `Slow startup apps: ${slowApps.map((s) => `${s.name} (${(s.durationMs / 1000).toFixed(1)}s)`).join(", ")}. Consider disabling via startup_programs.`
    );
  }

  const slowDrivers = slowItems.filter((i) => i.type === "Driver" && i.durationMs > 3000);
  if (slowDrivers.length > 0) {
    recommendations.push(
      `Slow drivers: ${slowDrivers.map((s) => `${s.name} (${(s.durationMs / 1000).toFixed(1)}s)`).join(", ")}. Update or check for hardware issues.`
    );
  }

  // Build summary
  const summaryLines = [
    `Boot Time: ${totalBootSeconds}s total`,
    "",
    "Boot Phases:",
    ...phases.map((p) => {
      const icon = p.status === "very_slow" ? "🔴" : p.status === "slow" ? "⚠️" : "✓";
      return `  ${icon} ${p.phase}: ${p.durationSeconds}s`;
    }),
  ];

  if (slowItems.length > 0) {
    summaryLines.push("", "Slowest Boot Items:");
    for (const item of slowItems.slice(0, 10)) {
      summaryLines.push(`  - ${item.name} [${item.type}]: ${(item.durationMs / 1000).toFixed(1)}s`);
    }
  }

  return {
    totalBootSeconds,
    phases,
    slowItems,
    summary: summaryLines.join("\n"),
    recommendations,
  };
}
