import { runPowerShell } from "../powershell.js";

interface RestorePoint {
  id: number;
  description: string;
  type: string;
  created: string;
  daysAgo: number;
}

interface SystemRestorePointsResult {
  enabled: boolean;
  restorePoints: RestorePoint[];
  totalCount: number;
  oldestDaysAgo: number;
  summary: string;
  recommendations: string[];
}

export async function systemRestorePoints(): Promise<SystemRestorePointsResult> {
  // Check if System Restore is enabled and list restore points
  const command = `$enabled = $false
try {
  $config = Get-ComputerRestorePoint -ErrorAction Stop
  $enabled = $true
} catch {
  # Check if it's a permissions issue vs disabled
  $regKey = Get-ItemProperty "HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\SystemRestore" -ErrorAction SilentlyContinue
  if ($regKey -and $regKey.RPSessionInterval -ge 0) {
    $enabled = $regKey.DisableSR -ne 1
  }
}

if (-not $enabled) {
  [PSCustomObject]@{
    Enabled = $false
    Points = @()
  }
} else {
  $points = Get-ComputerRestorePoint -ErrorAction SilentlyContinue | Sort-Object CreationTime -Descending | Select-Object -First 20 | ForEach-Object {
    $typeStr = switch($_.RestorePointType) {
      0 { "Application Install" }
      1 { "Application Uninstall" }
      6 { "Restore" }
      7 { "Checkpoint" }
      10 { "Device Driver Install" }
      11 { "First Run" }
      12 { "Modify Settings" }
      13 { "Cancelled Operation" }
      default { "System Checkpoint" }
    }
    $created = [Management.ManagementDateTimeConverter]::ToDateTime($_.CreationTime)
    $daysAgo = [math]::Floor(((Get-Date) - $created).TotalDays)
    [PSCustomObject]@{
      ID = $_.SequenceNumber
      Description = $_.Description
      Type = $typeStr
      Created = $created.ToString("yyyy-MM-dd HH:mm")
      DaysAgo = $daysAgo
    }
  }

  [PSCustomObject]@{
    Enabled = $true
    Points = if($points) { $points } else { @() }
  }
}`;

  const result = await runPowerShell(command, { timeout: 20000 });

  if (!result.success) {
    throw new Error(`Failed to get restore points: ${result.error}`);
  }

  const data = result.data as Record<string, unknown>;
  const enabled = Boolean(data.Enabled);

  if (!enabled) {
    return {
      enabled: false,
      restorePoints: [],
      totalCount: 0,
      oldestDaysAgo: 0,
      summary: "System Restore is disabled on this machine.",
      recommendations: [
        "⚠️ System Restore is disabled. You have no rollback safety net.",
        "Enable it: System Properties > System Protection > Configure > Turn on system protection.",
        "Recommended disk usage: 5-10% for restore point storage.",
      ],
    };
  }

  // Parse restore points
  const rawPoints = Array.isArray(data.Points) ? data.Points : data.Points ? [data.Points] : [];

  const restorePoints: RestorePoint[] = rawPoints.map((p: Record<string, unknown>) => ({
    id: Number(p.ID) || 0,
    description: String(p.Description || ""),
    type: String(p.Type || "Unknown"),
    created: String(p.Created || ""),
    daysAgo: Number(p.DaysAgo) || 0,
  }));

  const oldestDaysAgo = restorePoints.length > 0
    ? restorePoints[restorePoints.length - 1].daysAgo
    : 0;

  // Build recommendations
  const recommendations: string[] = [];

  if (restorePoints.length === 0) {
    recommendations.push(
      "⚠️ System Restore is enabled but no restore points exist. Create one now before making system changes."
    );
  }

  if (restorePoints.length > 0 && restorePoints[0].daysAgo > 7) {
    recommendations.push(
      `Most recent restore point is ${restorePoints[0].daysAgo} days old. Consider creating a fresh one before installing software or drivers.`
    );
  }

  if (oldestDaysAgo > 0 && oldestDaysAgo < 14) {
    recommendations.push(
      `Oldest restore point is only ${oldestDaysAgo} days old. If disk space allows, increase allocated storage for longer history.`
    );
  }

  // Check for driver install points (good practice indicator)
  const driverPoints = restorePoints.filter((p) => p.type === "Device Driver Install");
  if (driverPoints.length > 0) {
    recommendations.push(
      `${driverPoints.length} restore point(s) from driver installs — good, Windows is creating safety points before driver changes.`
    );
  }

  if (recommendations.length === 0) {
    recommendations.push("System Restore is properly configured with recent restore points available.");
  }

  // Build summary
  const summaryLines = [
    `System Restore: Enabled | ${restorePoints.length} restore point(s)`,
    restorePoints.length > 0 ? `  Most recent: ${restorePoints[0].created} (${restorePoints[0].daysAgo}d ago)` : "",
    restorePoints.length > 1 ? `  Oldest: ${restorePoints[restorePoints.length - 1].created} (${oldestDaysAgo}d ago)` : "",
    "",
    "Restore points:",
    ...restorePoints.slice(0, 10).map(
      (p) => `  - ${p.created} [${p.type}]: ${p.description}`
    ),
  ];

  if (restorePoints.length > 10) {
    summaryLines.push(`  ... and ${restorePoints.length - 10} more`);
  }

  return {
    enabled,
    restorePoints,
    totalCount: restorePoints.length,
    oldestDaysAgo,
    summary: summaryLines.filter(Boolean).join("\n"),
    recommendations,
  };
}
