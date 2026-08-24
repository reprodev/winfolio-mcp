import { runPowerShell } from "../powershell.js";

interface ThermalReading {
  source: string;
  temperatureC: number;
  status: "normal" | "warm" | "hot" | "critical";
}

interface ThermalStatusResult {
  readings: ThermalReading[];
  available: boolean;
  summary: string;
  recommendations: string[];
}

export async function thermalStatus(): Promise<ThermalStatusResult> {
  // Try multiple WMI sources for temperature data
  const command = `$readings = @()

# MSAcpi_ThermalZoneTemperature (most common source)
try {
  $thermal = Get-CimInstance -Namespace "root\\wmi" -ClassName MSAcpi_ThermalZoneTemperature -ErrorAction Stop
  foreach ($zone in $thermal) {
    $tempK = $zone.CurrentTemperature / 10
    $tempC = [math]::Round($tempK - 273.15, 1)
    if ($tempC -gt 0 -and $tempC -lt 150) {
      $readings += [PSCustomObject]@{
        Source = "Thermal Zone ($($zone.InstanceName))"
        TemperatureC = $tempC
      }
    }
  }
} catch {}

# Win32_TemperatureProbe (sometimes available)
try {
  $probes = Get-CimInstance -ClassName Win32_TemperatureProbe -ErrorAction Stop
  foreach ($probe in $probes) {
    if ($probe.CurrentReading) {
      $tempC = [math]::Round($probe.CurrentReading / 10, 1)
      if ($tempC -gt 0 -and $tempC -lt 150) {
        $readings += [PSCustomObject]@{
          Source = "Temperature Probe ($($probe.Description))"
          TemperatureC = $tempC
        }
      }
    }
  }
} catch {}

# CPU temperature via performance counters (Windows 10+)
try {
  $cpuTemp = (Get-Counter "\\Thermal Zone Information\\Temperature" -ErrorAction Stop).CounterSamples | ForEach-Object {
    $tempK = $_.CookedValue
    $tempC = [math]::Round($tempK - 273.15, 1)
    if ($tempC -gt 0 -and $tempC -lt 150) {
      [PSCustomObject]@{
        Source = "CPU (Performance Counter)"
        TemperatureC = $tempC
      }
    }
  }
  if ($cpuTemp) { $readings += $cpuTemp }
} catch {}

$readings | Select-Object -First 10`;

  const result = await runPowerShell(command, { timeout: 10000 });

  if (!result.success) {
    throw new Error(`Failed to read thermal data: ${result.error}`);
  }

  const rawReadings = Array.isArray(result.data) ? result.data : result.data ? [result.data] : [];

  const readings: ThermalReading[] = rawReadings.map((r: Record<string, unknown>) => {
    const tempC = Number(r.TemperatureC) || 0;
    let status: ThermalReading["status"] = "normal";
    if (tempC > 90) status = "critical";
    else if (tempC > 80) status = "hot";
    else if (tempC > 70) status = "warm";

    return {
      source: String(r.Source || "Unknown"),
      temperatureC: tempC,
      status,
    };
  });

  const available = readings.length > 0;

  if (!available) {
    return {
      readings: [],
      available: false,
      summary: "No thermal sensors accessible via WMI. Hardware monitoring may require admin privileges or third-party tools.",
      recommendations: [
        "Thermal data not available through standard WMI interfaces.",
        "This is common on desktops. Try running as Administrator, or use HWiNFO/Open Hardware Monitor for detailed temps.",
        "Laptop users: check manufacturer's utility (e.g., Lenovo Vantage, Dell Power Manager) for thermal data.",
      ],
    };
  }

  // Build recommendations
  const recommendations: string[] = [];
  const maxTemp = Math.max(...readings.map((r) => r.temperatureC));

  if (maxTemp > 90) {
    recommendations.push(
      "🔴 CRITICAL: Temperature exceeds 90°C! Check cooling — clean dust from fans, ensure good ventilation, or replace thermal paste."
    );
  } else if (maxTemp > 80) {
    recommendations.push(
      "⚠️ Temperature above 80°C — running hot. Ensure airflow is not blocked and fans are working. May throttle under load."
    );
  } else if (maxTemp > 70) {
    recommendations.push(
      "Temperature is warm but within acceptable range for load. Monitor if it increases."
    );
  } else {
    recommendations.push("Temperatures are within normal range. Cooling is adequate.");
  }

  // Build summary
  const summaryLines = [
    `Thermal Status: ${readings.length} sensor(s) | Max: ${maxTemp}°C`,
    "",
    ...readings.map((r) => {
      const icon = r.status === "critical" ? "🔴" : r.status === "hot" ? "🟠" : r.status === "warm" ? "🟡" : "🟢";
      return `  ${icon} ${r.source}: ${r.temperatureC}°C (${r.status})`;
    }),
  ];

  return {
    readings,
    available,
    summary: summaryLines.join("\n"),
    recommendations,
  };
}
