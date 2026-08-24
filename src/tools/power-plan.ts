import { runPowerShell } from "../powershell.js";

interface PowerPlanInfo {
  name: string;
  guid: string;
  isActive: boolean;
}

interface PowerPlanResult {
  activePlan: string;
  plans: PowerPlanInfo[];
  isThrottled: boolean;
  batteryMode: string | null;
  summary: string;
  recommendations: string[];
}

export async function powerPlan(): Promise<PowerPlanResult> {
  const command = `# Get all power plans and active plan
$plans = powercfg /list 2>$null
$activePlan = ""
$allPlans = @()

foreach ($line in $plans) {
  if ($line -match "GUID:\\s+([a-f0-9-]+)\\s+\\((.+?)\\)(\\s+\\*)?") {
    $guid = $Matches[1]
    $name = $Matches[2]
    $isActive = [bool]$Matches[3]
    if ($isActive) { $activePlan = $name }
    $allPlans += [PSCustomObject]@{
      Name = $name
      GUID = $guid
      IsActive = $isActive
    }
  }
}

# Check if on battery and battery saver mode
$batteryMode = $null
$battery = Get-CimInstance -ClassName Win32_Battery -ErrorAction SilentlyContinue
if ($battery) {
  $isCharging = $battery.BatteryStatus -in @(2, 3, 6, 7, 8, 9)
  if (-not $isCharging) {
    $batteryMode = "On battery"
    # Check battery saver
    $saver = (Get-ItemProperty "HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Power\\User\\PowerScheme" -ErrorAction SilentlyContinue)
    $batteryMode = "On battery power"
  } else {
    $batteryMode = "Plugged in"
  }
}

# Check if CPU is being throttled (max processor state < 100%)
$isThrottled = $false
try {
  $maxState = powercfg /query SCHEME_CURRENT SUB_PROCESSOR PROCTHROTTLEMAX 2>$null
  foreach ($line in $maxState) {
    if ($line -match "Current.*Setting.*0x([0-9a-fA-F]+)") {
      $pct = [Convert]::ToInt32($Matches[1], 16)
      if ($pct -lt 100) { $isThrottled = $true }
    }
  }
} catch {}

[PSCustomObject]@{
  ActivePlan = $activePlan
  Plans = $allPlans
  IsThrottled = $isThrottled
  BatteryMode = $batteryMode
}`;

  const result = await runPowerShell(command, { timeout: 10000 });

  if (!result.success) {
    throw new Error(`Failed to get power plan info: ${result.error}`);
  }

  const data = result.data as Record<string, unknown>;
  const activePlan = String(data.ActivePlan || "Unknown");
  const isThrottled = Boolean(data.IsThrottled);
  const batteryMode = data.BatteryMode ? String(data.BatteryMode) : null;

  const rawPlans = Array.isArray(data.Plans) ? data.Plans : data.Plans ? [data.Plans] : [];
  const plans: PowerPlanInfo[] = rawPlans.map((p: Record<string, unknown>) => ({
    name: String(p.Name || ""),
    guid: String(p.GUID || ""),
    isActive: Boolean(p.IsActive),
  }));

  // Build recommendations
  const recommendations: string[] = [];

  const lowerPlan = activePlan.toLowerCase();
  if (lowerPlan.includes("power saver") || lowerPlan.includes("energy")) {
    recommendations.push(
      "⚠️ Power Saver plan active — CPU and GPU are throttled. Switch to 'Balanced' or 'High Performance' for full speed."
    );
  }

  if (isThrottled) {
    recommendations.push(
      "⚠️ CPU max processor state is below 100% — performance is being limited by power settings."
    );
  }

  if (batteryMode === "On battery power" && !lowerPlan.includes("saver")) {
    recommendations.push(
      "Running on battery. Switch to Power Saver if battery life is more important than performance."
    );
  }

  if (lowerPlan.includes("high performance") || lowerPlan.includes("ultimate")) {
    recommendations.push(
      "High Performance plan active — maximum speed but higher power consumption and heat. Good for desktops, consider Balanced for laptops."
    );
  }

  if (lowerPlan.includes("balanced")) {
    recommendations.push("Balanced plan active — good default for most users. CPU scales with demand.");
  }

  if (recommendations.length === 0) {
    recommendations.push("Power plan configuration looks reasonable.");
  }

  // Build summary
  const summaryLines = [
    `Power Plan: ${activePlan}${isThrottled ? " (THROTTLED)" : ""}`,
    batteryMode ? `Battery: ${batteryMode}` : "",
    "",
    "Available plans:",
    ...plans.map((p) => `  ${p.isActive ? "→" : " "} ${p.name}`),
  ];

  return {
    activePlan,
    plans,
    isThrottled,
    batteryMode,
    summary: summaryLines.filter(Boolean).join("\n"),
    recommendations,
  };
}
