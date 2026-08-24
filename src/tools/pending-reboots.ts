import { runPowerShell } from "../powershell.js";

interface RebootFlag {
  source: string;
  reason: string;
  detected: boolean;
}

interface PendingRebootsResult {
  rebootRequired: boolean;
  flags: RebootFlag[];
  flagCount: number;
  summary: string;
  recommendations: string[];
}

export async function pendingReboots(): Promise<PendingRebootsResult> {
  const command = `$flags = @()

# Windows Update
$wuKey = "HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\WindowsUpdate\\Auto Update\\RebootRequired"
if (Test-Path $wuKey) {
  $flags += [PSCustomObject]@{ Source = "Windows Update"; Reason = "Updates installed that require restart"; Detected = $true }
}

# Component Based Servicing
$cbsKey = "HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Component Based Servicing\\RebootPending"
if (Test-Path $cbsKey) {
  $flags += [PSCustomObject]@{ Source = "Component Based Servicing"; Reason = "System component update pending restart"; Detected = $true }
}

# Pending File Rename Operations (files that need replacement on reboot)
$pfro = (Get-ItemProperty "HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Session Manager" -Name PendingFileRenameOperations -ErrorAction SilentlyContinue).PendingFileRenameOperations
if ($pfro -and $pfro.Count -gt 0) {
  $flags += [PSCustomObject]@{ Source = "File Rename Operations"; Reason = "$($pfro.Count) file(s) pending rename/delete on reboot"; Detected = $true }
}

# SCCM / ConfigMgr client
try {
  $sccm = Invoke-CimMethod -Namespace "root\\ccm\\ClientSDK" -ClassName CCM_ClientUtilities -MethodName DetermineIfRebootPending -ErrorAction Stop
  if ($sccm.RebootPending -or $sccm.IsHardRebootPending) {
    $flags += [PSCustomObject]@{ Source = "SCCM/ConfigMgr"; Reason = "Configuration Manager requires reboot"; Detected = $true }
  }
} catch {}

# Pending Computer Rename
$compNamePending = (Get-ItemProperty "HKLM:\\SYSTEM\\CurrentControlSet\\Control\\ComputerName\\ComputerName" -ErrorAction SilentlyContinue).ComputerName
$compNameActive = (Get-ItemProperty "HKLM:\\SYSTEM\\CurrentControlSet\\Control\\ComputerName\\ActiveComputerName" -ErrorAction SilentlyContinue).ComputerName
if ($compNamePending -and $compNameActive -and $compNamePending -ne $compNameActive) {
  $flags += [PSCustomObject]@{ Source = "Computer Rename"; Reason = "Computer name change pending (to '$compNamePending')"; Detected = $true }
}

# Domain Join
$domainJoinKey = "HKLM:\\SYSTEM\\CurrentControlSet\\Services\\Netlogon\\JoinDomain"
if (Test-Path $domainJoinKey) {
  $flags += [PSCustomObject]@{ Source = "Domain Join"; Reason = "Domain join operation pending restart"; Detected = $true }
}

$flags`;

  const result = await runPowerShell(command, { timeout: 10000 });

  if (!result.success) {
    throw new Error(`Failed to check pending reboots: ${result.error}`);
  }

  const rawFlags = Array.isArray(result.data) ? result.data : result.data ? [result.data] : [];

  const flags: RebootFlag[] = rawFlags.map((f: Record<string, unknown>) => ({
    source: String(f.Source || ""),
    reason: String(f.Reason || ""),
    detected: Boolean(f.Detected),
  }));

  const rebootRequired = flags.length > 0;

  // Build recommendations
  const recommendations: string[] = [];

  if (rebootRequired) {
    recommendations.push(
      `⚠️ Reboot required! ${flags.length} source(s) are requesting a restart.`
    );
    for (const flag of flags) {
      recommendations.push(`  - ${flag.source}: ${flag.reason}`);
    }
    recommendations.push("Schedule a reboot soon to complete pending operations and maintain system health.");
  } else {
    recommendations.push("No pending reboot required. System is up to date and fully applied.");
  }

  // Build summary
  const summaryLines = [
    rebootRequired
      ? `⚠️ REBOOT REQUIRED — ${flags.length} pending operation(s)`
      : `✓ No reboot required`,
    "",
  ];

  if (flags.length > 0) {
    summaryLines.push("Pending reboot sources:");
    for (const flag of flags) {
      summaryLines.push(`  - ${flag.source}: ${flag.reason}`);
    }
  }

  return {
    rebootRequired,
    flags,
    flagCount: flags.length,
    summary: summaryLines.join("\n"),
    recommendations,
  };
}
