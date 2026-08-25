import { runPowerShell } from "../powershell.js";

interface DiskInfo {
  model: string;
  mediaType: string;
  sizeTB: number;
  healthStatus: string;
  temperature: number | null;
  powerOnHours: number | null;
  wearLevel: number | null;
  interface: string;
  serialNumber: string;
}

interface DiskHealthResult {
  disks: DiskInfo[];
  allHealthy: boolean;
  summary: string;
  recommendations: string[];
}

export async function diskHealth(): Promise<DiskHealthResult> {
  const command = `$disks = Get-PhysicalDisk -ErrorAction SilentlyContinue | ForEach-Object {
  $reliability = Get-PhysicalDisk -UniqueId $_.UniqueId | Get-StorageReliabilityCounter -ErrorAction SilentlyContinue
  $temp = $null
  $poh = $null
  $wear = $null

  if ($reliability) {
    $temp = $reliability.Temperature
    $poh = $reliability.PowerOnHours
    $wear = $reliability.Wear
  }

  [PSCustomObject]@{
    Model = $_.FriendlyName
    MediaType = $_.MediaType.ToString()
    SizeTB = [math]::Round($_.Size / 1TB, 2)
    HealthStatus = $_.HealthStatus.ToString()
    Temperature = $temp
    PowerOnHours = $poh
    WearLevel = $wear
    Interface = $_.BusType.ToString()
    SerialNumber = $_.SerialNumber
  }
}

# Fallback: if no PhysicalDisk available, use WMI
if (-not $disks) {
  $disks = Get-CimInstance -ClassName Win32_DiskDrive -ErrorAction SilentlyContinue | ForEach-Object {
    [PSCustomObject]@{
      Model = $_.Model
      MediaType = if($_.MediaType -eq "Fixed hard disk media") { "HDD" } else { "Unknown" }
      SizeTB = [math]::Round($_.Size / 1TB, 2)
      HealthStatus = $_.Status
      Temperature = $null
      PowerOnHours = $null
      WearLevel = $null
      Interface = $_.InterfaceType
      SerialNumber = $_.SerialNumber
    }
  }
}

$disks`;

  const result = await runPowerShell(command, { timeout: 15000 });
  if (!result.success) throw new Error(`Failed to get disk health: ${result.error}`);

  const rawDisks = Array.isArray(result.data) ? result.data : result.data ? [result.data] : [];

  const disks: DiskInfo[] = rawDisks.map((d: Record<string, unknown>) => ({
    model: String(d.Model || "Unknown"),
    mediaType: String(d.MediaType || "Unknown"),
    sizeTB: Number(d.SizeTB) || 0,
    healthStatus: String(d.HealthStatus || "Unknown"),
    temperature: d.Temperature != null ? Number(d.Temperature) : null,
    powerOnHours: d.PowerOnHours != null ? Number(d.PowerOnHours) : null,
    wearLevel: d.WearLevel != null ? Number(d.WearLevel) : null,
    interface: String(d.Interface || ""),
    serialNumber: String(d.SerialNumber || "").trim(),
  }));

  const allHealthy = disks.every((d) => d.healthStatus === "Healthy" || d.healthStatus === "OK");

  const recommendations: string[] = [];

  for (const disk of disks) {
    if (disk.healthStatus !== "Healthy" && disk.healthStatus !== "OK") {
      recommendations.push(`🔴 ${disk.model}: Health status is "${disk.healthStatus}" — back up data immediately and consider replacing.`);
    }

    if (disk.wearLevel !== null && disk.wearLevel > 80) {
      recommendations.push(`⚠️ ${disk.model}: SSD wear level at ${disk.wearLevel}% — approaching end of life. Plan replacement.`);
    } else if (disk.wearLevel !== null && disk.wearLevel > 50) {
      recommendations.push(`${disk.model}: SSD wear at ${disk.wearLevel}% — mid-life, monitor over time.`);
    }

    if (disk.temperature !== null && disk.temperature > 55) {
      recommendations.push(`⚠️ ${disk.model}: Temperature ${disk.temperature}°C — running hot. Check airflow.`);
    }

    if (disk.powerOnHours !== null && disk.powerOnHours > 40000) {
      const years = (disk.powerOnHours / 8760).toFixed(1);
      recommendations.push(`${disk.model}: ${disk.powerOnHours} power-on hours (~${years} years). ${disk.mediaType === "HDD" ? "HDDs typically last 3-5 years." : "Monitor SMART data."}`);
    }
  }

  if (allHealthy && recommendations.length === 0) {
    recommendations.push("All drives report healthy status. No signs of impending failure.");
  }

  return {
    disks,
    allHealthy,
    summary: [
      `Disk Health: ${disks.length} drive(s) | ${allHealthy ? "All healthy ✓" : "⚠️ Issues detected"}`,
      "",
      ...disks.map((d) => {
        const icon = d.healthStatus === "Healthy" || d.healthStatus === "OK" ? "✓" : "🔴";
        const details = [
          `${d.sizeTB}TB ${d.mediaType}`,
          d.interface,
          d.temperature !== null ? `${d.temperature}°C` : null,
          d.powerOnHours !== null ? `${d.powerOnHours}h on` : null,
          d.wearLevel !== null ? `${d.wearLevel}% wear` : null,
        ].filter(Boolean).join(" | ");
        return `  ${icon} ${d.model} — ${details} [${d.healthStatus}]`;
      }),
    ].join("\n"),
    recommendations,
  };
}
