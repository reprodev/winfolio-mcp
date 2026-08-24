import { runPowerShell } from "../powershell.js";

interface GpuInfo {
  name: string;
  driver: string;
  driverDate: string;
  adapterRam: string;
  status: string;
  resolution: string;
  refreshRate: number;
}

interface GpuStatusResult {
  gpus: GpuInfo[];
  summary: string;
  recommendations: string[];
}

export async function gpuStatus(): Promise<GpuStatusResult> {
  // Get GPU info via WMI - covers both integrated and discrete GPUs
  const gpuCommand = `Get-CimInstance -ClassName Win32_VideoController | ForEach-Object {
    [PSCustomObject]@{
      Name = $_.Name
      Driver = $_.DriverVersion
      DriverDate = if($_.DriverDate) { $_.DriverDate.ToString("yyyy-MM-dd") } else { "Unknown" }
      AdapterRAM = if($_.AdapterRAM -gt 0) { [math]::Round($_.AdapterRAM / 1GB, 1).ToString() + " GB" } else { "Shared" }
      Status = $_.Status
      Resolution = "$($_.CurrentHorizontalResolution)x$($_.CurrentVerticalResolution)"
      RefreshRate = [int]$_.CurrentRefreshRate
    }
  }`;

  const result = await runPowerShell(gpuCommand);

  if (!result.success) {
    throw new Error(`Failed to get GPU status: ${result.error}`);
  }

  const rawGpus = Array.isArray(result.data) ? result.data : result.data ? [result.data] : [];

  const gpus: GpuInfo[] = rawGpus.map((g: Record<string, unknown>) => ({
    name: String(g.Name || "Unknown GPU"),
    driver: String(g.Driver || "Unknown"),
    driverDate: String(g.DriverDate || "Unknown"),
    adapterRam: String(g.AdapterRAM || "Unknown"),
    status: String(g.Status || "Unknown"),
    resolution: String(g.Resolution || "Unknown"),
    refreshRate: Number(g.RefreshRate) || 0,
  }));

  // Try to get GPU utilization via performance counters (may not be available on all systems)
  let gpuUtilization: number | null = null;
  try {
    const utilCommand = `(Get-Counter '\\GPU Engine(*engtype_3D)\\Utilization Percentage' -ErrorAction Stop).CounterSamples | Measure-Object -Property CookedValue -Sum | Select-Object -ExpandProperty Sum | ForEach-Object { [math]::Round($_, 1) }`;
    const utilResult = await runPowerShell(utilCommand, { timeout: 5000 });
    if (utilResult.success && utilResult.data !== null) {
      gpuUtilization = Number(utilResult.data);
    }
  } catch {
    // GPU utilization counters not available on all systems
  }

  // Build recommendations
  const recommendations: string[] = [];

  for (const gpu of gpus) {
    if (gpu.status !== "OK") {
      recommendations.push(`⚠️ GPU '${gpu.name}' status is '${gpu.status}' — may need attention.`);
    }

    // Check for very old drivers (rough heuristic based on date string)
    if (gpu.driverDate && gpu.driverDate !== "Unknown") {
      const driverYear = parseInt(gpu.driverDate.substring(0, 4), 10);
      const currentYear = new Date().getFullYear();
      if (currentYear - driverYear > 2) {
        recommendations.push(
          `GPU '${gpu.name}' driver is from ${gpu.driverDate} — consider updating for better performance and compatibility.`
        );
      }
    }

    // Check for integrated GPU with shared memory (often a laptop)
    if (gpu.adapterRam === "Shared") {
      recommendations.push(
        `'${gpu.name}' uses shared system memory (integrated GPU). This is normal for laptops and light workloads.`
      );
    }
  }

  if (gpuUtilization !== null && gpuUtilization > 90) {
    recommendations.push(
      `GPU utilization is very high (${gpuUtilization}%). Check for heavy rendering, games, or crypto-mining processes.`
    );
  }

  if (gpus.length > 1) {
    recommendations.push(
      "Multiple GPUs detected. Ensure your apps are using the correct GPU (Settings > Display > Graphics)."
    );
  }

  if (recommendations.length === 0) {
    recommendations.push("GPU configuration looks healthy. Drivers are up to date.");
  }

  // Build summary
  const summaryLines = [
    `GPUs detected: ${gpus.length}`,
    ...gpus.map((g, i) => [
      `  ${i + 1}. ${g.name}`,
      `     VRAM: ${g.adapterRam} | Driver: ${g.driver} (${g.driverDate})`,
      `     Resolution: ${g.resolution} @ ${g.refreshRate}Hz | Status: ${g.status}`,
    ].join("\n")),
  ];

  if (gpuUtilization !== null) {
    summaryLines.push("", `GPU 3D Utilization: ${gpuUtilization}%`);
  }

  return {
    gpus,
    summary: summaryLines.join("\n"),
    recommendations,
  };
}
