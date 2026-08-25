import { runPowerShell } from "../powershell.js";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { homedir } from "node:os";

interface PerformanceSnapshot {
  timestamp: string;
  cpu: { usagePercent: number; processCount: number; threadCount: number };
  memory: { totalGB: number; usedGB: number; usedPercent: number; availableGB: number };
  disk: { drives: DriveSnapshot[] };
  network: { adapterCount: number };
  topProcesses: { name: string; memoryMB: number; cpuSeconds: number }[];
}

interface DriveSnapshot {
  letter: string;
  totalGB: number;
  freeGB: number;
  usedPercent: number;
}

interface Comparison {
  metric: string;
  previous: string;
  current: string;
  change: string;
  severity: "ok" | "warning" | "critical";
}

interface PerformanceBaselineResult {
  snapshot: PerformanceSnapshot;
  previousSnapshot: PerformanceSnapshot | null;
  comparisons: Comparison[];
  summary: string;
  recommendations: string[];
}

const BASELINE_DIR = join(homedir(), ".winfolio");
const BASELINE_FILE = join(BASELINE_DIR, "baseline.json");

async function loadPreviousBaseline(): Promise<PerformanceSnapshot | null> {
  try {
    const content = await readFile(BASELINE_FILE, "utf-8");
    return JSON.parse(content) as PerformanceSnapshot;
  } catch {
    return null;
  }
}

async function saveBaseline(snapshot: PerformanceSnapshot): Promise<void> {
  try {
    await mkdir(BASELINE_DIR, { recursive: true });
    await writeFile(BASELINE_FILE, JSON.stringify(snapshot, null, 2), "utf-8");
  } catch {
    // Best-effort save
  }
}

export async function performanceBaseline(params?: {
  save?: boolean;
}): Promise<PerformanceBaselineResult> {
  const { save = true } = params || {};

  // Collect current system metrics
  const metricsCommand = `$cpu = Get-CimInstance -ClassName Win32_Processor
$os = Get-CimInstance -ClassName Win32_OperatingSystem
$procs = Get-Process | Measure-Object
$threads = (Get-Process | Measure-Object -Property Threads -Sum).Sum

# CPU usage (sample over 1 second)
$cpuUsage = (Get-Counter '\\Processor(_Total)\\% Processor Time' -SampleInterval 1 -MaxSamples 1).CounterSamples.CookedValue

$totalMemGB = [math]::Round($os.TotalVisibleMemorySize / 1MB, 2)
$freeMemGB = [math]::Round($os.FreePhysicalMemory / 1MB, 2)
$usedMemGB = [math]::Round($totalMemGB - $freeMemGB, 2)
$memPercent = [math]::Round(($usedMemGB / $totalMemGB) * 100, 1)

[PSCustomObject]@{
  CpuUsage = [math]::Round($cpuUsage, 1)
  ProcessCount = $procs.Count
  ThreadCount = $threads
  TotalMemGB = $totalMemGB
  UsedMemGB = $usedMemGB
  AvailableMemGB = $freeMemGB
  MemPercent = $memPercent
}`;

  const drivesCommand = `Get-CimInstance -ClassName Win32_LogicalDisk -Filter "DriveType=3" | ForEach-Object {
  [PSCustomObject]@{
    Letter = $_.DeviceID
    TotalGB = [math]::Round($_.Size / 1GB, 1)
    FreeGB = [math]::Round($_.FreeSpace / 1GB, 1)
    UsedPercent = [math]::Round((($_.Size - $_.FreeSpace) / $_.Size) * 100, 1)
  }
}`;

  const topProcsCommand = `Get-Process | Where-Object { $_.WorkingSet64 -gt 0 } | Sort-Object WorkingSet64 -Descending | Select-Object -First 10 | ForEach-Object {
  [PSCustomObject]@{
    Name = $_.Name
    MemoryMB = [math]::Round($_.WorkingSet64 / 1MB, 1)
    CpuSeconds = [math]::Round($_.CPU, 1)
  }
}`;

  const networkCommand = `(Get-NetAdapter | Where-Object { $_.Status -eq 'Up' } | Measure-Object).Count`;

  const [metricsResult, drivesResult, topProcsResult, networkResult] = await Promise.all([
    runPowerShell(metricsCommand, { timeout: 15000 }),
    runPowerShell(drivesCommand),
    runPowerShell(topProcsCommand),
    runPowerShell(networkCommand, { parseJson: false }),
  ]);

  if (!metricsResult.success) {
    throw new Error(`Failed to collect performance metrics: ${metricsResult.error}`);
  }

  const metrics = metricsResult.data as Record<string, unknown>;

  // Parse drives
  const rawDrives = drivesResult.success
    ? Array.isArray(drivesResult.data) ? drivesResult.data : drivesResult.data ? [drivesResult.data] : []
    : [];

  const drives: DriveSnapshot[] = rawDrives.map((d: Record<string, unknown>) => ({
    letter: String(d.Letter || ""),
    totalGB: Number(d.TotalGB) || 0,
    freeGB: Number(d.FreeGB) || 0,
    usedPercent: Number(d.UsedPercent) || 0,
  }));

  // Parse top processes
  const rawProcs = topProcsResult.success
    ? Array.isArray(topProcsResult.data) ? topProcsResult.data : topProcsResult.data ? [topProcsResult.data] : []
    : [];

  const topProcesses = rawProcs.map((p: Record<string, unknown>) => ({
    name: String(p.Name || ""),
    memoryMB: Number(p.MemoryMB) || 0,
    cpuSeconds: Number(p.CpuSeconds) || 0,
  }));

  const adapterCount = networkResult.success ? parseInt(String(networkResult.data).trim(), 10) || 0 : 0;

  // Build current snapshot
  const snapshot: PerformanceSnapshot = {
    timestamp: new Date().toISOString(),
    cpu: {
      usagePercent: Number(metrics.CpuUsage) || 0,
      processCount: Number(metrics.ProcessCount) || 0,
      threadCount: Number(metrics.ThreadCount) || 0,
    },
    memory: {
      totalGB: Number(metrics.TotalMemGB) || 0,
      usedGB: Number(metrics.UsedMemGB) || 0,
      usedPercent: Number(metrics.MemPercent) || 0,
      availableGB: Number(metrics.AvailableMemGB) || 0,
    },
    disk: { drives },
    network: { adapterCount },
    topProcesses,
  };

  // Load previous baseline for comparison
  const previousSnapshot = await loadPreviousBaseline();

  // Save current as new baseline
  if (save) {
    await saveBaseline(snapshot);
  }

  // Generate comparisons
  const comparisons: Comparison[] = [];

  if (previousSnapshot) {
    // CPU comparison
    const cpuDiff = snapshot.cpu.usagePercent - previousSnapshot.cpu.usagePercent;
    comparisons.push({
      metric: "CPU Usage",
      previous: `${previousSnapshot.cpu.usagePercent}%`,
      current: `${snapshot.cpu.usagePercent}%`,
      change: `${cpuDiff > 0 ? "+" : ""}${cpuDiff.toFixed(1)}%`,
      severity: snapshot.cpu.usagePercent > 90 ? "critical" : snapshot.cpu.usagePercent > 70 ? "warning" : "ok",
    });

    // Memory comparison
    const memDiff = snapshot.memory.usedPercent - previousSnapshot.memory.usedPercent;
    comparisons.push({
      metric: "Memory Usage",
      previous: `${previousSnapshot.memory.usedPercent}% (${previousSnapshot.memory.usedGB}GB)`,
      current: `${snapshot.memory.usedPercent}% (${snapshot.memory.usedGB}GB)`,
      change: `${memDiff > 0 ? "+" : ""}${memDiff.toFixed(1)}%`,
      severity: snapshot.memory.usedPercent > 90 ? "critical" : snapshot.memory.usedPercent > 80 ? "warning" : "ok",
    });

    // Process count
    const procDiff = snapshot.cpu.processCount - previousSnapshot.cpu.processCount;
    comparisons.push({
      metric: "Process Count",
      previous: String(previousSnapshot.cpu.processCount),
      current: String(snapshot.cpu.processCount),
      change: `${procDiff > 0 ? "+" : ""}${procDiff}`,
      severity: procDiff > 50 ? "warning" : "ok",
    });

    // Disk comparisons
    for (const drive of snapshot.disk.drives) {
      const prevDrive = previousSnapshot.disk.drives.find((d) => d.letter === drive.letter);
      if (prevDrive) {
        const freeDiff = drive.freeGB - prevDrive.freeGB;
        comparisons.push({
          metric: `Disk ${drive.letter} Free`,
          previous: `${prevDrive.freeGB}GB`,
          current: `${drive.freeGB}GB`,
          change: `${freeDiff > 0 ? "+" : ""}${freeDiff.toFixed(1)}GB`,
          severity: drive.usedPercent > 95 ? "critical" : drive.usedPercent > 85 ? "warning" : "ok",
        });
      }
    }
  }

  // Build recommendations
  const recommendations: string[] = [];

  if (!previousSnapshot) {
    recommendations.push(
      "First baseline captured! Run this tool again later to see how your system metrics have changed over time."
    );
  }

  const criticalComparisons = comparisons.filter((c) => c.severity === "critical");
  const warningComparisons = comparisons.filter((c) => c.severity === "warning");

  if (criticalComparisons.length > 0) {
    for (const c of criticalComparisons) {
      recommendations.push(`🔴 ${c.metric} is critical: ${c.current} (changed ${c.change} from baseline)`);
    }
  }

  if (warningComparisons.length > 0) {
    for (const c of warningComparisons) {
      recommendations.push(`⚠️ ${c.metric}: ${c.current} (changed ${c.change} from baseline)`);
    }
  }

  if (snapshot.memory.usedPercent > 85) {
    recommendations.push(
      `Memory at ${snapshot.memory.usedPercent}% — top consumers: ${topProcesses.slice(0, 3).map((p) => `${p.name} (${p.memoryMB}MB)`).join(", ")}`
    );
  }

  for (const drive of drives) {
    if (drive.usedPercent > 90) {
      recommendations.push(`Disk ${drive.letter} is ${drive.usedPercent}% full (${drive.freeGB}GB free). Consider cleanup.`);
    }
  }

  if (recommendations.length === 0) {
    recommendations.push("All metrics within normal range. No degradation detected since last baseline.");
  }

  // Build summary
  const summaryLines = [
    `Performance Baseline — ${new Date().toLocaleString()}`,
    "",
    `CPU: ${snapshot.cpu.usagePercent}% | Processes: ${snapshot.cpu.processCount} | Threads: ${snapshot.cpu.threadCount}`,
    `Memory: ${snapshot.memory.usedGB}GB / ${snapshot.memory.totalGB}GB (${snapshot.memory.usedPercent}%)`,
    `Disk: ${drives.map((d) => `${d.letter} ${d.usedPercent}% used (${d.freeGB}GB free)`).join(" | ")}`,
    `Network adapters: ${adapterCount} active`,
  ];

  if (previousSnapshot) {
    const prevTime = new Date(previousSnapshot.timestamp).toLocaleString();
    summaryLines.push(
      "",
      `Compared to baseline from: ${prevTime}`,
      ...comparisons.map((c) => {
        const icon = c.severity === "critical" ? "🔴" : c.severity === "warning" ? "⚠️" : "✓";
        return `  ${icon} ${c.metric}: ${c.previous} → ${c.current} (${c.change})`;
      })
    );
  } else {
    summaryLines.push("", "No previous baseline found — this snapshot is now the baseline.");
  }

  if (save) {
    summaryLines.push("", `Baseline saved to: ${BASELINE_FILE}`);
  }

  return {
    snapshot,
    previousSnapshot,
    comparisons,
    summary: summaryLines.join("\n"),
    recommendations,
  };
}
