import { runPowerShell } from "../powershell.js";

interface BatteryInfo {
  hasBattery: boolean;
  chargePercent: number;
  isCharging: boolean;
  status: string;
  estimatedMinutes: number | null;
  designCapacity: number | null;
  fullChargeCapacity: number | null;
  healthPercent: number | null;
  cycleCount: number | null;
}

interface BatteryStatusResult {
  battery: BatteryInfo;
  summary: string;
  recommendations: string[];
}

export async function batteryStatus(): Promise<BatteryStatusResult> {
  const command = `$battery = Get-CimInstance -ClassName Win32_Battery -ErrorAction SilentlyContinue
if (-not $battery) {
  [PSCustomObject]@{
    HasBattery = $false
    ChargePercent = 0
    IsCharging = $false
    Status = "NoBattery"
    EstimatedMinutes = $null
    DesignCapacity = $null
    FullChargeCapacity = $null
    HealthPercent = $null
    CycleCount = $null
  }
} else {
  $status = switch ($battery.BatteryStatus) {
    1 { "Discharging" }
    2 { "AC Power" }
    3 { "Fully Charged" }
    4 { "Low" }
    5 { "Critical" }
    6 { "Charging" }
    7 { "Charging (High)" }
    8 { "Charging (Low)" }
    9 { "Charging (Critical)" }
    10 { "Undefined" }
    11 { "Partially Charged" }
    default { "Unknown" }
  }

  $isCharging = $battery.BatteryStatus -in @(2, 3, 6, 7, 8, 9)
  $estimatedMins = if ($battery.EstimatedRunTime -and $battery.EstimatedRunTime -lt 71582788) { $battery.EstimatedRunTime } else { $null }

  # Try to get health info from BatteryStaticData (may require admin)
  $designCap = $null
  $fullChargeCap = $null
  $healthPct = $null
  $cycles = $null

  try {
    $staticData = Get-CimInstance -Namespace "ROOT\\WMI" -ClassName BatteryStaticData -ErrorAction Stop
    $designCap = $staticData.DesignedCapacity
  } catch {}

  try {
    $fullData = Get-CimInstance -Namespace "ROOT\\WMI" -ClassName BatteryFullChargedCapacity -ErrorAction Stop
    $fullChargeCap = $fullData.FullChargedCapacity
  } catch {}

  try {
    $cycleData = Get-CimInstance -Namespace "ROOT\\WMI" -ClassName BatteryCycleCount -ErrorAction Stop
    $cycles = $cycleData.CycleCount
  } catch {}

  if ($designCap -and $fullChargeCap -and $designCap -gt 0) {
    $healthPct = [math]::Round(($fullChargeCap / $designCap) * 100, 1)
  }

  [PSCustomObject]@{
    HasBattery = $true
    ChargePercent = $battery.EstimatedChargeRemaining
    IsCharging = $isCharging
    Status = $status
    EstimatedMinutes = $estimatedMins
    DesignCapacity = $designCap
    FullChargeCapacity = $fullChargeCap
    HealthPercent = $healthPct
    CycleCount = $cycles
  }
}`;

  const result = await runPowerShell(command, { timeout: 10000 });

  if (!result.success) {
    throw new Error(`Failed to get battery status: ${result.error}`);
  }

  const data = result.data as Record<string, unknown>;

  const battery: BatteryInfo = {
    hasBattery: Boolean(data.HasBattery),
    chargePercent: Number(data.ChargePercent) || 0,
    isCharging: Boolean(data.IsCharging),
    status: String(data.Status || "Unknown"),
    estimatedMinutes: data.EstimatedMinutes != null ? Number(data.EstimatedMinutes) : null,
    designCapacity: data.DesignCapacity != null ? Number(data.DesignCapacity) : null,
    fullChargeCapacity: data.FullChargeCapacity != null ? Number(data.FullChargeCapacity) : null,
    healthPercent: data.HealthPercent != null ? Number(data.HealthPercent) : null,
    cycleCount: data.CycleCount != null ? Number(data.CycleCount) : null,
  };

  // No battery — desktop
  if (!battery.hasBattery) {
    return {
      battery,
      summary: "No battery detected — this appears to be a desktop system or the battery is not recognized.",
      recommendations: [
        "No battery present. This system runs on AC power only.",
        "If this is a laptop and you expected a battery, check Device Manager for battery driver issues.",
      ],
    };
  }

  // Build recommendations
  const recommendations: string[] = [];

  if (battery.chargePercent <= 20 && !battery.isCharging) {
    recommendations.push(
      `⚠️ Battery is at ${battery.chargePercent}% and not charging. Plug in soon to avoid unexpected shutdown.`
    );
  }

  if (battery.status === "Critical") {
    recommendations.push("🔴 Battery is at CRITICAL level. Connect power immediately.");
  }

  if (battery.healthPercent !== null) {
    if (battery.healthPercent < 50) {
      recommendations.push(
        `⚠️ Battery health is ${battery.healthPercent}% — severely degraded. Consider replacing the battery.`
      );
    } else if (battery.healthPercent < 80) {
      recommendations.push(
        `Battery health is ${battery.healthPercent}% — showing wear. Battery replacement may be needed within a year.`
      );
    } else {
      recommendations.push(`Battery health: ${battery.healthPercent}% — good condition.`);
    }
  }

  if (battery.cycleCount !== null && battery.cycleCount > 500) {
    recommendations.push(
      `Battery has ${battery.cycleCount} charge cycles. Most laptop batteries are rated for 300–500 cycles before significant degradation.`
    );
  }

  if (recommendations.length === 0) {
    recommendations.push("Battery is in good shape. No issues detected.");
  }

  // Build summary
  const timeStr = battery.estimatedMinutes
    ? `${Math.floor(battery.estimatedMinutes / 60)}h ${battery.estimatedMinutes % 60}m remaining`
    : "Estimate not available";

  const summaryLines = [
    `Battery: ${battery.chargePercent}% — ${battery.status}`,
    `  ${battery.isCharging ? "Charging" : "On battery power"}`,
    `  Time remaining: ${timeStr}`,
  ];

  if (battery.healthPercent !== null) {
    summaryLines.push(`  Health: ${battery.healthPercent}%`);
  }
  if (battery.cycleCount !== null) {
    summaryLines.push(`  Cycle count: ${battery.cycleCount}`);
  }

  return {
    battery,
    summary: summaryLines.join("\n"),
    recommendations,
  };
}
