import { runPowerShell } from "../powershell.js";

interface DriverIssue {
  deviceName: string;
  status: string;
  problem: string;
  driverVersion: string;
  driverDate: string;
  class: string;
}

interface DriverIssuesResult {
  issues: DriverIssue[];
  totalDevices: number;
  problemCount: number;
  summary: string;
  recommendations: string[];
}

export async function driverIssues(): Promise<DriverIssuesResult> {
  const command = `$totalDevices = (Get-PnpDevice -ErrorAction SilentlyContinue | Measure-Object).Count

# Get devices with problems (not OK status)
$problems = Get-PnpDevice -ErrorAction SilentlyContinue | Where-Object { $_.Status -ne 'OK' } | ForEach-Object {
  $driver = Get-PnpDeviceProperty -InstanceId $_.InstanceId -KeyName "DEVPKEY_Device_DriverVersion" -ErrorAction SilentlyContinue
  $driverDate = Get-PnpDeviceProperty -InstanceId $_.InstanceId -KeyName "DEVPKEY_Device_DriverDate" -ErrorAction SilentlyContinue

  $problem = switch($_.Problem) {
    "CM_PROB_DISABLED" { "Device is disabled" }
    "CM_PROB_FAILED_START" { "Device failed to start" }
    "CM_PROB_FAILED_INSTALL" { "Driver not installed" }
    "CM_PROB_MISSING_DRIVER" { "Driver missing" }
    "CM_PROB_NEED_RESTART" { "Restart needed" }
    "CM_PROB_DRIVER_FAILED_LOAD" { "Driver failed to load" }
    default { if($_.Problem) { $_.Problem.ToString() } else { $_.Status } }
  }

  [PSCustomObject]@{
    DeviceName = $_.FriendlyName
    Status = $_.Status
    Problem = $problem
    DriverVersion = if($driver.Data) { $driver.Data } else { "" }
    DriverDate = if($driverDate.Data) { $driverDate.Data.ToString("yyyy-MM-dd") } else { "" }
    Class = $_.Class
  }
}

# Also get devices with very old drivers (potential issues)
$oldDrivers = Get-PnpDevice -Status OK -ErrorAction SilentlyContinue | ForEach-Object {
  $driverDate = Get-PnpDeviceProperty -InstanceId $_.InstanceId -KeyName "DEVPKEY_Device_DriverDate" -ErrorAction SilentlyContinue
  if ($driverDate.Data -and $driverDate.Data -lt (Get-Date).AddYears(-5)) {
    $driverVer = Get-PnpDeviceProperty -InstanceId $_.InstanceId -KeyName "DEVPKEY_Device_DriverVersion" -ErrorAction SilentlyContinue
    [PSCustomObject]@{
      DeviceName = $_.FriendlyName
      Status = "OK (outdated driver)"
      Problem = "Driver over 5 years old"
      DriverVersion = if($driverVer.Data) { $driverVer.Data } else { "" }
      DriverDate = $driverDate.Data.ToString("yyyy-MM-dd")
      Class = $_.Class
    }
  }
} | Select-Object -First 10

[PSCustomObject]@{
  TotalDevices = $totalDevices
  Problems = if($problems) { @($problems) } else { @() }
  OldDrivers = if($oldDrivers) { @($oldDrivers) } else { @() }
}`;

  const result = await runPowerShell(command, { timeout: 20000 });
  if (!result.success) throw new Error(`Failed to check driver issues: ${result.error}`);

  const data = result.data as Record<string, unknown>;
  const totalDevices = Number(data.TotalDevices) || 0;
  const rawProblems = Array.isArray(data.Problems) ? data.Problems : data.Problems ? [data.Problems] : [];
  const rawOld = Array.isArray(data.OldDrivers) ? data.OldDrivers : data.OldDrivers ? [data.OldDrivers] : [];

  const issues: DriverIssue[] = [...rawProblems, ...rawOld].map((d: Record<string, unknown>) => ({
    deviceName: String(d.DeviceName || "Unknown"),
    status: String(d.Status || ""),
    problem: String(d.Problem || ""),
    driverVersion: String(d.DriverVersion || ""),
    driverDate: String(d.DriverDate || ""),
    class: String(d.Class || ""),
  }));

  const problemCount = rawProblems.length;

  const recommendations: string[] = [];

  if (problemCount > 0) {
    const failedStart = issues.filter((i) => i.problem.includes("failed"));
    const disabled = issues.filter((i) => i.problem.includes("disabled"));
    const missing = issues.filter((i) => i.problem.includes("missing") || i.problem.includes("not installed"));

    if (missing.length > 0) {
      recommendations.push(`🔴 ${missing.length} device(s) missing drivers: ${missing.slice(0, 3).map((i) => i.deviceName).join(", ")}. Check Windows Update or manufacturer site.`);
    }
    if (failedStart.length > 0) {
      recommendations.push(`⚠️ ${failedStart.length} device(s) failed to start. Try: Device Manager > right-click > Update/Reinstall driver.`);
    }
    if (disabled.length > 0) {
      recommendations.push(`${disabled.length} device(s) intentionally disabled.`);
    }
  }

  if (rawOld.length > 0) {
    recommendations.push(`${rawOld.length} device(s) have drivers over 5 years old. Consider updating for security and compatibility.`);
  }

  if (problemCount === 0 && rawOld.length === 0) {
    recommendations.push("All devices have working drivers. No issues detected.");
  }

  return {
    issues,
    totalDevices,
    problemCount,
    summary: [
      `Drivers: ${totalDevices} devices | ${problemCount} with problems | ${rawOld.length} outdated`,
      "",
      ...issues.slice(0, 15).map((i) => {
        const icon = i.status === "Error" ? "🔴" : i.status.includes("outdated") ? "⚠️" : "○";
        return `  ${icon} ${i.deviceName} [${i.class}] — ${i.problem}${i.driverDate ? " (" + i.driverDate + ")" : ""}`;
      }),
    ].join("\n"),
    recommendations,
  };
}
