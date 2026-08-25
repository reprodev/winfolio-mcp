import { runPowerShell } from "../powershell.js";

interface TaskManagerSummaryResult {
  cpu: { usagePercent: number; speed: string; cores: number; threads: number; processes: number };
  memory: { usedGB: number; totalGB: number; usedPercent: number; cached: number; committed: string };
  disk: { readMBps: number; writeMBps: number; activeTime: number };
  network: { sentKBps: number; receivedKBps: number };
  gpu: { usagePercent: number | null };
  summary: string;
  recommendations: string[];
}

export async function taskManagerSummary(): Promise<TaskManagerSummaryResult> {
  const command = `# CPU
$cpu = Get-CimInstance -ClassName Win32_Processor | Select-Object -First 1
$cpuUsage = (Get-Counter '\\Processor(_Total)\\% Processor Time' -SampleInterval 1 -MaxSamples 1).CounterSamples.CookedValue

# Memory
$os = Get-CimInstance -ClassName Win32_OperatingSystem
$totalGB = [math]::Round($os.TotalVisibleMemorySize / 1MB, 1)
$freeGB = [math]::Round($os.FreePhysicalMemory / 1MB, 1)
$usedGB = [math]::Round($totalGB - $freeGB, 1)
$cached = [math]::Round(($os.FreePhysicalMemory + (Get-Counter '\\Memory\\Cache Bytes' -ErrorAction SilentlyContinue).CounterSamples.CookedValue / 1MB) / 1024, 1)
$commitUsed = (Get-Counter '\\Memory\\Committed Bytes' -ErrorAction SilentlyContinue).CounterSamples.CookedValue
$commitLimit = (Get-Counter '\\Memory\\Commit Limit' -ErrorAction SilentlyContinue).CounterSamples.CookedValue
$commitStr = [math]::Round($commitUsed / 1GB, 1).ToString() + "/" + [math]::Round($commitLimit / 1GB, 1).ToString() + " GB"

# Disk
$diskRead = (Get-Counter '\\PhysicalDisk(_Total)\\Disk Read Bytes/sec' -ErrorAction SilentlyContinue).CounterSamples.CookedValue
$diskWrite = (Get-Counter '\\PhysicalDisk(_Total)\\Disk Write Bytes/sec' -ErrorAction SilentlyContinue).CounterSamples.CookedValue
$diskActive = (Get-Counter '\\PhysicalDisk(_Total)\\% Disk Time' -ErrorAction SilentlyContinue).CounterSamples.CookedValue

# Network
$netSent = (Get-Counter '\\Network Interface(*)\\Bytes Sent/sec' -ErrorAction SilentlyContinue).CounterSamples | Measure-Object -Property CookedValue -Sum
$netRecv = (Get-Counter '\\Network Interface(*)\\Bytes Received/sec' -ErrorAction SilentlyContinue).CounterSamples | Measure-Object -Property CookedValue -Sum

# GPU (if available)
$gpuUsage = $null
try {
  $gpuCounters = (Get-Counter '\\GPU Engine(*engtype_3D)\\Utilization Percentage' -ErrorAction Stop).CounterSamples
  $gpuUsage = [math]::Round(($gpuCounters | Measure-Object -Property CookedValue -Sum).Sum, 1)
} catch {}

$procs = (Get-Process | Measure-Object).Count

[PSCustomObject]@{
  CpuUsage = [math]::Round($cpuUsage, 1)
  CpuSpeed = $cpu.MaxClockSpeed.ToString() + " MHz"
  CpuCores = $cpu.NumberOfCores
  CpuThreads = $cpu.NumberOfLogicalProcessors
  Processes = $procs
  MemUsedGB = $usedGB
  MemTotalGB = $totalGB
  MemPercent = [math]::Round(($usedGB / $totalGB) * 100, 1)
  MemCached = $cached
  MemCommit = $commitStr
  DiskReadMBps = [math]::Round($diskRead / 1MB, 1)
  DiskWriteMBps = [math]::Round($diskWrite / 1MB, 1)
  DiskActive = [math]::Round($diskActive, 1)
  NetSentKBps = [math]::Round($netSent.Sum / 1KB, 1)
  NetRecvKBps = [math]::Round($netRecv.Sum / 1KB, 1)
  GpuUsage = $gpuUsage
}`;

  const result = await runPowerShell(command, { timeout: 15000 });
  if (!result.success) throw new Error(`Failed to get task manager summary: ${result.error}`);

  const data = result.data as Record<string, unknown>;

  const info: TaskManagerSummaryResult = {
    cpu: {
      usagePercent: Number(data.CpuUsage) || 0,
      speed: String(data.CpuSpeed || ""),
      cores: Number(data.CpuCores) || 0,
      threads: Number(data.CpuThreads) || 0,
      processes: Number(data.Processes) || 0,
    },
    memory: {
      usedGB: Number(data.MemUsedGB) || 0,
      totalGB: Number(data.MemTotalGB) || 0,
      usedPercent: Number(data.MemPercent) || 0,
      cached: Number(data.MemCached) || 0,
      committed: String(data.MemCommit || ""),
    },
    disk: {
      readMBps: Number(data.DiskReadMBps) || 0,
      writeMBps: Number(data.DiskWriteMBps) || 0,
      activeTime: Number(data.DiskActive) || 0,
    },
    network: {
      sentKBps: Number(data.NetSentKBps) || 0,
      receivedKBps: Number(data.NetRecvKBps) || 0,
    },
    gpu: {
      usagePercent: data.GpuUsage != null ? Number(data.GpuUsage) : null,
    },
    summary: "",
    recommendations: [],
  };

  const recommendations: string[] = [];

  if (info.cpu.usagePercent > 90) recommendations.push("🔴 CPU usage >90% — system is under heavy load.");
  else if (info.cpu.usagePercent > 70) recommendations.push("⚠️ CPU usage >70% — moderate load.");

  if (info.memory.usedPercent > 90) recommendations.push("🔴 RAM usage >90% — close unused apps or add RAM.");
  else if (info.memory.usedPercent > 80) recommendations.push("⚠️ RAM usage >80% — getting tight.");

  if (info.disk.activeTime > 90) recommendations.push("⚠️ Disk is >90% active — possible I/O bottleneck.");

  if (info.gpu.usagePercent !== null && info.gpu.usagePercent > 90) recommendations.push("GPU usage >90% — heavy rendering or gaming load.");

  if (recommendations.length === 0) recommendations.push("System is running within normal parameters.");

  info.recommendations = recommendations;
  info.summary = [
    "┌─ Task Manager Summary ─────────────────────┐",
    `│ CPU:     ${info.cpu.usagePercent}% | ${info.cpu.cores}C/${info.cpu.threads}T @ ${info.cpu.speed} | ${info.cpu.processes} processes`,
    `│ Memory:  ${info.memory.usedGB}/${info.memory.totalGB} GB (${info.memory.usedPercent}%) | Commit: ${info.memory.committed}`,
    `│ Disk:    R: ${info.disk.readMBps} MB/s | W: ${info.disk.writeMBps} MB/s | Active: ${info.disk.activeTime}%`,
    `│ Network: ↓ ${info.network.receivedKBps} KB/s | ↑ ${info.network.sentKBps} KB/s`,
    info.gpu.usagePercent !== null ? `│ GPU:     ${info.gpu.usagePercent}% 3D utilization` : "│ GPU:     N/A",
    "└────────────────────────────────────────────┘",
  ].join("\n");

  return info;
}
