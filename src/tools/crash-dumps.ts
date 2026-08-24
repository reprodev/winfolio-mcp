import { runPowerShell } from "../powershell.js";

interface CrashDump {
  file: string;
  date: string;
  sizeMB: number;
  type: "minidump" | "full" | "kernel" | "app";
  faultingModule: string;
  bugCheck: string;
}

interface CrashDumpsResult {
  dumps: CrashDump[];
  totalCount: number;
  totalSizeMB: number;
  recentCrashes: number;
  summary: string;
  recommendations: string[];
}

export async function crashDumps(): Promise<CrashDumpsResult> {
  const command = `$dumps = @()

# Check minidump directory (BSOD minidumps)
$miniPath = "$env:SystemRoot\\Minidump"
if (Test-Path $miniPath) {
  Get-ChildItem -Path $miniPath -Filter "*.dmp" -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 10 | ForEach-Object {
    $dumps += [PSCustomObject]@{
      File = $_.Name
      Date = $_.LastWriteTime.ToString("yyyy-MM-dd HH:mm")
      SizeMB = [math]::Round($_.Length / 1MB, 1)
      Type = "minidump"
      FaultingModule = ""
      BugCheck = ""
    }
  }
}

# Check for full memory dump
$fullDump = "$env:SystemRoot\\MEMORY.DMP"
if (Test-Path $fullDump) {
  $fi = Get-Item $fullDump
  $dumps += [PSCustomObject]@{
    File = "MEMORY.DMP"
    Date = $fi.LastWriteTime.ToString("yyyy-MM-dd HH:mm")
    SizeMB = [math]::Round($fi.Length / 1MB, 1)
    Type = "full"
    FaultingModule = ""
    BugCheck = ""
  }
}

# Check for application crash dumps in user temp
$appDumpPath = "$env:LOCALAPPDATA\\CrashDumps"
if (Test-Path $appDumpPath) {
  Get-ChildItem -Path $appDumpPath -Filter "*.dmp" -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 10 | ForEach-Object {
    $appName = $_.Name -replace "\\.\\d+\\.dmp$",""
    $dumps += [PSCustomObject]@{
      File = $_.Name
      Date = $_.LastWriteTime.ToString("yyyy-MM-dd HH:mm")
      SizeMB = [math]::Round($_.Length / 1MB, 1)
      Type = "app"
      FaultingModule = $appName
      BugCheck = ""
    }
  }
}

# Check WER (Windows Error Reporting) for recent BugCheck info
$bugChecks = Get-WinEvent -FilterHashtable @{LogName='System'; Id=1001; ProviderName='Microsoft-Windows-WER-SystemErrorReporting'} -MaxEvents 5 -ErrorAction SilentlyContinue | ForEach-Object {
  $msg = $_.Message
  $bugCheckCode = ""
  if ($msg -match "code\\s+(0x[0-9a-fA-F]+)") { $bugCheckCode = $Matches[1] }
  [PSCustomObject]@{
    Date = $_.TimeCreated.ToString("yyyy-MM-dd HH:mm")
    BugCheck = $bugCheckCode
  }
}

[PSCustomObject]@{
  Dumps = $dumps
  BugChecks = if($bugChecks) { $bugChecks } else { @() }
}`;

  const result = await runPowerShell(command, { timeout: 20000 });

  if (!result.success) {
    throw new Error(`Failed to scan crash dumps: ${result.error}`);
  }

  const data = result.data as Record<string, unknown>;
  const rawDumps = Array.isArray(data.Dumps) ? data.Dumps : data.Dumps ? [data.Dumps] : [];
  const rawBugChecks = Array.isArray(data.BugChecks) ? data.BugChecks : data.BugChecks ? [data.BugChecks] : [];

  const dumps: CrashDump[] = rawDumps.map((d: Record<string, unknown>) => ({
    file: String(d.File || ""),
    date: String(d.Date || ""),
    sizeMB: Number(d.SizeMB) || 0,
    type: String(d.Type || "minidump") as CrashDump["type"],
    faultingModule: String(d.FaultingModule || ""),
    bugCheck: String(d.BugCheck || ""),
  }));

  // Attach bug check codes to minidumps where possible
  for (let i = 0; i < Math.min(dumps.length, rawBugChecks.length); i++) {
    const bc = rawBugChecks[i] as Record<string, unknown>;
    if (bc.BugCheck && dumps[i].type === "minidump") {
      dumps[i].bugCheck = String(bc.BugCheck);
    }
  }

  const totalSizeMB = dumps.reduce((sum, d) => sum + d.sizeMB, 0);
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const recentCrashes = dumps.filter((d) => new Date(d.date) > thirtyDaysAgo).length;

  // Build recommendations
  const recommendations: string[] = [];

  if (recentCrashes > 3) {
    recommendations.push(
      `🔴 ${recentCrashes} crash dump(s) in the last 30 days. System is unstable — investigate drivers and hardware.`
    );
  } else if (recentCrashes > 0) {
    recommendations.push(
      `⚠️ ${recentCrashes} crash dump(s) in the last 30 days. Monitor for patterns.`
    );
  }

  const fullDump = dumps.find((d) => d.type === "full");
  if (fullDump && fullDump.sizeMB > 1024) {
    recommendations.push(
      `MEMORY.DMP is ${(fullDump.sizeMB / 1024).toFixed(1)}GB. Delete with 'del %SystemRoot%\\MEMORY.DMP' to free space (set dump type to "Small" in System Settings).`
    );
  }

  if (totalSizeMB > 500) {
    recommendations.push(
      `Crash dumps using ${(totalSizeMB / 1024).toFixed(1)}GB of disk space. Consider cleaning up old dumps.`
    );
  }

  const appDumps = dumps.filter((d) => d.type === "app");
  if (appDumps.length > 5) {
    const appNames = [...new Set(appDumps.map((d) => d.faultingModule))];
    recommendations.push(
      `${appDumps.length} application crash dumps. Frequently crashing apps: ${appNames.slice(0, 3).join(", ")}`
    );
  }

  if (dumps.length === 0) {
    recommendations.push("No crash dumps found. System appears stable — no BSODs or app crashes recorded.");
  }

  if (recommendations.length === 0) {
    recommendations.push("Crash dump files exist but no recent issues. System is stable.");
  }

  // Build summary
  const summaryLines = [
    `Crash Dumps: ${dumps.length} file(s) | ${totalSizeMB > 1024 ? `${(totalSizeMB / 1024).toFixed(1)}GB` : `${totalSizeMB}MB`} total | ${recentCrashes} in last 30 days`,
    "",
    ...dumps.slice(0, 10).map((d) => {
      const extra = d.bugCheck ? ` [${d.bugCheck}]` : d.faultingModule ? ` [${d.faultingModule}]` : "";
      return `  - ${d.date} | ${d.file} (${d.sizeMB}MB, ${d.type})${extra}`;
    }),
  ];

  if (dumps.length === 0) {
    summaryLines.push("  No crash dumps found — system is stable.");
  }

  return {
    dumps,
    totalCount: dumps.length,
    totalSizeMB,
    recentCrashes,
    summary: summaryLines.join("\n"),
    recommendations,
  };
}
