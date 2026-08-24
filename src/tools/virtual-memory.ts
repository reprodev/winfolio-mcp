import { runPowerShell } from "../powershell.js";

interface PageFileInfo {
  path: string;
  allocatedMB: number;
  usedMB: number;
  peakMB: number;
}

interface VirtualMemoryResult {
  physicalTotalGB: number;
  physicalUsedGB: number;
  commitTotalGB: number;
  commitUsedGB: number;
  commitPeakGB: number;
  pageFiles: PageFileInfo[];
  isAutoManaged: boolean;
  summary: string;
  recommendations: string[];
}

export async function virtualMemory(): Promise<VirtualMemoryResult> {
  const command = `$os = Get-CimInstance -ClassName Win32_OperatingSystem
$pf = Get-CimInstance -ClassName Win32_PageFileUsage -ErrorAction SilentlyContinue

$physTotalGB = [math]::Round($os.TotalVisibleMemorySize / 1MB, 2)
$physUsedGB = [math]::Round(($os.TotalVisibleMemorySize - $os.FreePhysicalMemory) / 1MB, 2)

# Commit charge from performance counters
$commitLimit = (Get-Counter '\\Memory\\Commit Limit' -ErrorAction SilentlyContinue).CounterSamples.CookedValue
$commitUsed = (Get-Counter '\\Memory\\Committed Bytes' -ErrorAction SilentlyContinue).CounterSamples.CookedValue

$commitTotalGB = if($commitLimit) { [math]::Round($commitLimit / 1GB, 2) } else { 0 }
$commitUsedGB = if($commitUsed) { [math]::Round($commitUsed / 1GB, 2) } else { 0 }

# Peak commit
$commitPeak = (Get-Counter '\\Memory\\Commit Limit' -ErrorAction SilentlyContinue).CounterSamples.CookedValue
$commitPeakGB = $commitUsedGB  # Approximate — true peak needs perfmon history

$pageFiles = @()
if ($pf) {
  foreach ($p in $pf) {
    $pageFiles += [PSCustomObject]@{
      Path = $p.Name
      AllocatedMB = $p.AllocatedBaseSize
      UsedMB = $p.CurrentUsage
      PeakMB = $p.PeakUsage
    }
  }
}

# Check if page file is auto-managed
$autoManaged = $false
try {
  $cs = Get-CimInstance -ClassName Win32_ComputerSystem
  $autoManaged = $cs.AutomaticManagedPagefile
} catch {}

[PSCustomObject]@{
  PhysicalTotalGB = $physTotalGB
  PhysicalUsedGB = $physUsedGB
  CommitTotalGB = $commitTotalGB
  CommitUsedGB = $commitUsedGB
  CommitPeakGB = $commitPeakGB
  PageFiles = $pageFiles
  IsAutoManaged = $autoManaged
}`;

  const result = await runPowerShell(command, { timeout: 10000 });
  if (!result.success) throw new Error(`Failed to get virtual memory info: ${result.error}`);

  const data = result.data as Record<string, unknown>;
  const rawPf = Array.isArray(data.PageFiles) ? data.PageFiles : data.PageFiles ? [data.PageFiles] : [];

  const pageFiles: PageFileInfo[] = rawPf.map((p: Record<string, unknown>) => ({
    path: String(p.Path || ""),
    allocatedMB: Number(p.AllocatedMB) || 0,
    usedMB: Number(p.UsedMB) || 0,
    peakMB: Number(p.PeakMB) || 0,
  }));

  const info: VirtualMemoryResult = {
    physicalTotalGB: Number(data.PhysicalTotalGB) || 0,
    physicalUsedGB: Number(data.PhysicalUsedGB) || 0,
    commitTotalGB: Number(data.CommitTotalGB) || 0,
    commitUsedGB: Number(data.CommitUsedGB) || 0,
    commitPeakGB: Number(data.CommitPeakGB) || 0,
    pageFiles,
    isAutoManaged: Boolean(data.IsAutoManaged),
    summary: "",
    recommendations: [],
  };

  const recommendations: string[] = [];
  const commitPercent = info.commitTotalGB > 0 ? (info.commitUsedGB / info.commitTotalGB) * 100 : 0;

  if (commitPercent > 90) {
    recommendations.push("🔴 Commit charge is >90% — system may run out of virtual memory. Close apps or increase page file size.");
  } else if (commitPercent > 75) {
    recommendations.push("⚠️ Commit charge is >75%. Heavy workloads may exhaust virtual memory.");
  }

  const totalPfUsed = pageFiles.reduce((s, p) => s + p.usedMB, 0);
  const totalPfAlloc = pageFiles.reduce((s, p) => s + p.allocatedMB, 0);
  if (totalPfUsed > 0 && totalPfAlloc > 0) {
    const pfPercent = (totalPfUsed / totalPfAlloc) * 100;
    if (pfPercent > 80) {
      recommendations.push(`Page file is ${pfPercent.toFixed(0)}% used. Consider increasing size or adding RAM.`);
    }
  }

  if (!info.isAutoManaged) {
    recommendations.push("Page file is manually configured. Auto-managed is recommended unless you have a specific reason.");
  }

  if (pageFiles.length === 0) {
    recommendations.push("⚠️ No page file detected! This can cause crashes when physical RAM is exhausted. Re-enable the page file.");
  }

  if (recommendations.length === 0) {
    recommendations.push("Virtual memory configuration looks healthy.");
  }

  info.recommendations = recommendations;
  info.summary = [
    `Physical RAM: ${info.physicalUsedGB}GB / ${info.physicalTotalGB}GB`,
    `Commit Charge: ${info.commitUsedGB}GB / ${info.commitTotalGB}GB (${commitPercent.toFixed(0)}%)`,
    `Page File: ${info.isAutoManaged ? "Auto-managed" : "Manual"}`,
    ...pageFiles.map((p) => `  - ${p.path}: ${p.usedMB}MB used / ${p.allocatedMB}MB allocated (peak: ${p.peakMB}MB)`),
  ].join("\n");

  return info;
}
