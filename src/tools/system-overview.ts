import { runPowerShell } from "../powershell.js";

interface SystemOverviewData {
  os: {
    name: string;
    version: string;
    build: string;
    architecture: string;
  };
  cpu: {
    name: string;
    cores: number;
    usagePercent: number;
  };
  memory: {
    totalGB: number;
    usedGB: number;
    freeGB: number;
    usagePercent: number;
  };
  uptime: {
    days: number;
    hours: number;
    minutes: number;
    formatted: string;
  };
}

interface SystemOverviewResult {
  data: SystemOverviewData;
  summary: string;
  recommendations: string[];
}

export async function systemOverview(): Promise<SystemOverviewResult> {
  const command = `$os = Get-CimInstance Win32_OperatingSystem
$cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
$uptime = (Get-Date) - $os.LastBootUpTime
[PSCustomObject]@{ OSName = $os.Caption; OSVersion = $os.Version; OSBuild = $os.BuildNumber; OSArch = $os.OSArchitecture; CPUName = $cpu.Name; CPUCores = $cpu.NumberOfLogicalProcessors; CPUUsage = $cpu.LoadPercentage; TotalMemoryGB = [math]::Round($os.TotalVisibleMemorySize / 1MB, 2); FreeMemoryGB = [math]::Round($os.FreePhysicalMemory / 1MB, 2); UptimeDays = $uptime.Days; UptimeHours = $uptime.Hours; UptimeMinutes = $uptime.Minutes }`;

  const result = await runPowerShell(command);

  if (!result.success || !result.data) {
    throw new Error(`Failed to get system overview: ${result.error || "Unknown error"}`);
  }

  const raw = result.data as Record<string, unknown>;

  const totalGB = Number(raw.TotalMemoryGB) || 0;
  const freeGB = Number(raw.FreeMemoryGB) || 0;
  const usedGB = Math.round((totalGB - freeGB) * 100) / 100;
  const memUsagePercent = totalGB > 0 ? Math.round(((totalGB - freeGB) / totalGB) * 100) : 0;
  const cpuUsage = Number(raw.CPUUsage) || 0;
  const uptimeDays = Number(raw.UptimeDays) || 0;
  const uptimeHours = Number(raw.UptimeHours) || 0;
  const uptimeMinutes = Number(raw.UptimeMinutes) || 0;

  const data: SystemOverviewData = {
    os: {
      name: String(raw.OSName || "Unknown"),
      version: String(raw.OSVersion || "Unknown"),
      build: String(raw.OSBuild || "Unknown"),
      architecture: String(raw.OSArch || "Unknown"),
    },
    cpu: {
      name: String(raw.CPUName || "Unknown").trim(),
      cores: Number(raw.CPUCores) || 0,
      usagePercent: cpuUsage,
    },
    memory: {
      totalGB,
      usedGB,
      freeGB,
      usagePercent: memUsagePercent,
    },
    uptime: {
      days: uptimeDays,
      hours: uptimeHours,
      minutes: uptimeMinutes,
      formatted: `${uptimeDays}d ${uptimeHours}h ${uptimeMinutes}m`,
    },
  };

  // Build recommendations
  const recommendations: string[] = [];

  if (memUsagePercent >= 90) {
    recommendations.push(
      `CRITICAL: RAM usage is at ${memUsagePercent}% (${usedGB}GB / ${totalGB}GB). Close unused applications or browser tabs immediately to prevent system instability.`
    );
  } else if (memUsagePercent >= 75) {
    recommendations.push(
      `WARNING: RAM usage is at ${memUsagePercent}% (${usedGB}GB / ${totalGB}GB). Consider closing some applications if you notice slowness.`
    );
  }

  if (cpuUsage >= 90) {
    recommendations.push(
      `CRITICAL: CPU usage is at ${cpuUsage}%. A process may be stuck or under heavy load. Use the top_processes tool to identify what's consuming CPU.`
    );
  } else if (cpuUsage >= 70) {
    recommendations.push(
      `WARNING: CPU usage is elevated at ${cpuUsage}%. This is fine temporarily but investigate if sustained.`
    );
  }

  if (uptimeDays >= 14) {
    recommendations.push(
      `Your system has been running for ${uptimeDays} days. Consider restarting to apply pending Windows updates and free accumulated memory leaks.`
    );
  } else if (uptimeDays >= 7) {
    recommendations.push(
      `System uptime is ${uptimeDays} days. A restart in the next few days would help apply updates and clear stale processes.`
    );
  }

  if (recommendations.length === 0) {
    recommendations.push("System looks healthy. No immediate actions needed.");
  }

  // Build summary
  const summary = [
    `OS: ${data.os.name} (Build ${data.os.build}, ${data.os.architecture})`,
    `CPU: ${data.cpu.name} — ${data.cpu.cores} cores, ${cpuUsage}% utilization`,
    `RAM: ${usedGB}GB / ${totalGB}GB used (${memUsagePercent}%)`,
    `Uptime: ${data.uptime.formatted}`,
  ].join("\n");

  return { data, summary, recommendations };
}
