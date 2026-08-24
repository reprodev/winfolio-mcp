import { runPowerShell } from "../powershell.js";

interface TimeSyncResult {
  currentTime: string;
  timeZone: string;
  ntpServer: string;
  lastSync: string;
  clockSkewMs: number | null;
  serviceRunning: boolean;
  summary: string;
  recommendations: string[];
}

export async function timeSync(): Promise<TimeSyncResult> {
  const command = `$timeInfo = w32tm /query /status 2>$null
$ntpServer = ""
$lastSync = ""
$skew = $null

foreach ($line in $timeInfo) {
  if ($line -match "Source:\\s+(.+)") { $ntpServer = $Matches[1].Trim() }
  if ($line -match "Last Successful Sync Time:\\s+(.+)") { $lastSync = $Matches[1].Trim() }
  if ($line -match "Root Dispersion:\\s+(.+)s") {
    $skewVal = $Matches[1].Trim() -replace "[^0-9.]",""
    if ($skewVal) { $skew = [math]::Round([double]$skewVal * 1000, 1) }
  }
}

$service = Get-Service w32time -ErrorAction SilentlyContinue
$tz = [System.TimeZoneInfo]::Local

[PSCustomObject]@{
  CurrentTime = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
  TimeZone = $tz.DisplayName
  NTPServer = if($ntpServer) { $ntpServer } else { "Not configured" }
  LastSync = if($lastSync) { $lastSync } else { "Never" }
  ClockSkewMs = $skew
  ServiceRunning = ($service.Status -eq 'Running')
}`;

  const result = await runPowerShell(command, { timeout: 10000 });
  if (!result.success) throw new Error(`Failed to get time sync info: ${result.error}`);

  const data = result.data as Record<string, unknown>;

  const info: TimeSyncResult = {
    currentTime: String(data.CurrentTime || ""),
    timeZone: String(data.TimeZone || ""),
    ntpServer: String(data.NTPServer || "Not configured"),
    lastSync: String(data.LastSync || "Never"),
    clockSkewMs: data.ClockSkewMs != null ? Number(data.ClockSkewMs) : null,
    serviceRunning: Boolean(data.ServiceRunning),
    summary: "",
    recommendations: [],
  };

  const recommendations: string[] = [];

  if (!info.serviceRunning) {
    recommendations.push("⚠️ Windows Time service (w32time) is not running. Time may drift. Start it: 'net start w32time'");
  }

  if (info.ntpServer === "Not configured" || info.ntpServer === "Free-running System Clock") {
    recommendations.push("⚠️ No NTP server configured. Clock may drift, causing auth and certificate issues. Run: 'w32tm /config /manualpeerlist:time.windows.com /syncfromflags:manual'");
  }

  if (info.clockSkewMs !== null && info.clockSkewMs > 1000) {
    recommendations.push(`Clock dispersion is ${info.clockSkewMs}ms — higher than ideal. Force sync: 'w32tm /resync'`);
  }

  if (info.lastSync === "Never") {
    recommendations.push("System has never synced time. Run 'w32tm /resync' to sync now.");
  }

  if (recommendations.length === 0) {
    recommendations.push("Time synchronization is healthy. Clock is in sync with NTP server.");
  }

  info.recommendations = recommendations;
  info.summary = [
    `Time: ${info.currentTime}`,
    `Zone: ${info.timeZone}`,
    `NTP Server: ${info.ntpServer}`,
    `Last Sync: ${info.lastSync}`,
    `W32Time Service: ${info.serviceRunning ? "Running" : "Stopped"}`,
    info.clockSkewMs !== null ? `Clock Dispersion: ${info.clockSkewMs}ms` : "",
  ].filter(Boolean).join("\n");

  return info;
}
