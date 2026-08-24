import { runPowerShell } from "../powershell.js";

interface MonitorInfo {
  name: string;
  resolution: string;
  refreshRate: number;
  scaling: number;
  primary: boolean;
  size: string;
  connection: string;
}

interface DisplayInfoResult {
  monitors: MonitorInfo[];
  totalResolution: string;
  summary: string;
  recommendations: string[];
}

export async function displayInfo(): Promise<DisplayInfoResult> {
  const command = `# Get monitor info from WMI and CIM
$monitors = @()

# Detailed monitor info
Get-CimInstance -Namespace "root\\wmi" -ClassName WmiMonitorBasicDisplayParams -ErrorAction SilentlyContinue | ForEach-Object {
  $id = $_.InstanceName
  $widthCm = $_.MaxHorizontalImageSize
  $heightCm = $_.MaxVerticalImageSize
  $diagonal = if($widthCm -and $heightCm) { [math]::Round([math]::Sqrt($widthCm * $widthCm + $heightCm * $heightCm) / 2.54, 1) } else { 0 }

  # Get connection type
  $connInfo = Get-CimInstance -Namespace "root\\wmi" -ClassName WmiMonitorConnectionParams -ErrorAction SilentlyContinue | Where-Object { $_.InstanceName -eq $id }
  $connType = switch([int]$connInfo.VideoOutputTechnology) {
    0 { "VGA" }; 4 { "DVI" }; 5 { "HDMI" }; 10 { "DisplayPort" }; 11 { "DisplayPort" }
    default { "Other" }
  }

  $monitors += [PSCustomObject]@{
    InstanceId = $id
    DiagonalInch = $diagonal
    Connection = $connType
  }
}

# Get resolution and refresh rate from Win32_VideoController
$displays = Get-CimInstance -ClassName Win32_VideoController | Where-Object { $_.CurrentHorizontalResolution -gt 0 } | ForEach-Object {
  [PSCustomObject]@{
    Name = $_.Name
    Resolution = "$($_.CurrentHorizontalResolution)x$($_.CurrentVerticalResolution)"
    HRes = $_.CurrentHorizontalResolution
    VRes = $_.CurrentVerticalResolution
    RefreshRate = [int]$_.CurrentRefreshRate
  }
}

# Get DPI scaling
$scaling = 100
try {
  $dpi = (Get-ItemProperty "HKCU:\\Control Panel\\Desktop\\WindowMetrics" -ErrorAction SilentlyContinue).AppliedDPI
  if ($dpi) { $scaling = [math]::Round(($dpi / 96) * 100) }
} catch {}

# Combine info
$result = @()
$i = 0
foreach ($disp in $displays) {
  $mon = if($i -lt $monitors.Count) { $monitors[$i] } else { $null }
  $result += [PSCustomObject]@{
    Name = $disp.Name
    Resolution = $disp.Resolution
    RefreshRate = $disp.RefreshRate
    Scaling = $scaling
    Primary = ($i -eq 0)
    Size = if($mon -and $mon.DiagonalInch -gt 0) { "$($mon.DiagonalInch) in" } else { "Unknown" }
    Connection = if($mon) { $mon.Connection } else { "Unknown" }
  }
  $i++
}

$result`;

  const result = await runPowerShell(command, { timeout: 15000 });

  if (!result.success) {
    throw new Error(`Failed to get display info: ${result.error}`);
  }

  const rawMonitors = Array.isArray(result.data) ? result.data : result.data ? [result.data] : [];

  const monitors: MonitorInfo[] = rawMonitors.map((m: Record<string, unknown>) => ({
    name: String(m.Name || "Unknown"),
    resolution: String(m.Resolution || "Unknown"),
    refreshRate: Number(m.RefreshRate) || 60,
    scaling: Number(m.Scaling) || 100,
    primary: Boolean(m.Primary),
    size: String(m.Size || "Unknown"),
    connection: String(m.Connection || "Unknown"),
  }));

  // Calculate total resolution for multi-monitor
  const totalRes = monitors.length > 1
    ? `${monitors.length} monitors`
    : monitors[0]?.resolution || "Unknown";

  // Build recommendations
  const recommendations: string[] = [];

  for (const mon of monitors) {
    if (mon.refreshRate < 60) {
      recommendations.push(`${mon.name}: Refresh rate is ${mon.refreshRate}Hz — check display settings for higher options.`);
    }
    if (mon.scaling > 150) {
      recommendations.push(`Display scaling at ${mon.scaling}% — some apps may appear blurry. Per-app DPI settings can help.`);
    }
  }

  if (monitors.length > 1) {
    const rates = monitors.map((m) => m.refreshRate);
    if (new Set(rates).size > 1) {
      recommendations.push(
        `Mixed refresh rates detected (${rates.join("Hz, ")}Hz). This can cause stuttering on some systems — consider matching rates.`
      );
    }
  }

  if (monitors.length === 0) {
    recommendations.push("No active displays detected. This is unusual — check GPU driver status.");
  }

  if (recommendations.length === 0) {
    recommendations.push("Display configuration looks good.");
  }

  return {
    monitors,
    totalResolution: totalRes,
    summary: [
      `Displays: ${monitors.length} monitor(s)`,
      "",
      ...monitors.map((m, i) => [
        `  ${i + 1}. ${m.name}${m.primary ? " (Primary)" : ""}`,
        `     ${m.resolution} @ ${m.refreshRate}Hz | Scale: ${m.scaling}% | ${m.size} | ${m.connection}`,
      ].join("\n")),
    ].join("\n"),
    recommendations,
  };
}
