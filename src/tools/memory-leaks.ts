import { runPowerShell } from "../powershell.js";

interface LeakyProcess {
  name: string;
  pid: number;
  workingSetMB: number;
  privateMB: number;
  virtualMB: number;
  handleCount: number;
  threadCount: number;
  cpuSeconds: number;
  suspectedLeak: boolean;
  reason: string;
}

interface MemoryLeaksResult {
  processes: LeakyProcess[];
  suspectedCount: number;
  totalMemoryUsedGB: number;
  summary: string;
  recommendations: string[];
}

export async function memoryLeaks(): Promise<MemoryLeaksResult> {
  // Get processes with high memory and indicators of leaks
  // Leak indicators: high private bytes vs working set, excessive handles, high virtual memory
  const command = `Get-Process | Where-Object { $_.WorkingSet64 -gt 100MB } | Sort-Object PrivateMemorySize64 -Descending | Select-Object -First 20 | ForEach-Object {
  $workingMB = [math]::Round($_.WorkingSet64 / 1MB, 1)
  $privateMB = [math]::Round($_.PrivateMemorySize64 / 1MB, 1)
  $virtualMB = [math]::Round($_.VirtualMemorySize64 / 1MB, 1)

  # Heuristics for leak detection
  $suspected = $false
  $reason = ""

  # Private bytes much larger than working set suggests memory allocated but paged out (leak accumulation)
  if ($privateMB -gt $workingMB * 2 -and $privateMB -gt 500) {
    $suspected = $true
    $reason = "Private bytes (" + $privateMB + "MB) >> working set (" + $workingMB + "MB)"
  }

  # Excessive handles often indicate resource leaks
  if ($_.HandleCount -gt 5000) {
    $suspected = $true
    $reason = if($reason) { $reason + "; " } else { "" }
    $reason += "Excessive handles (" + $_.HandleCount + ")"
  }

  # Very high virtual memory relative to private (fragmentation/leak)
  if ($virtualMB -gt 10000 -and $privateMB -gt 1000) {
    $suspected = $true
    $reason = if($reason) { $reason + "; " } else { "" }
    $reason += "High virtual memory (" + $virtualMB + "MB)"
  }

  [PSCustomObject]@{
    Name = $_.Name
    PID = $_.Id
    WorkingSetMB = $workingMB
    PrivateMB = $privateMB
    VirtualMB = $virtualMB
    HandleCount = $_.HandleCount
    ThreadCount = $_.Threads.Count
    CPUSeconds = [math]::Round($_.CPU, 1)
    SuspectedLeak = $suspected
    Reason = $reason
  }
}`;

  const result = await runPowerShell(command, { timeout: 15000 });

  if (!result.success) {
    throw new Error(`Failed to analyze memory leaks: ${result.error}`);
  }

  const rawProcs = Array.isArray(result.data) ? result.data : result.data ? [result.data] : [];

  const processes: LeakyProcess[] = rawProcs.map((p: Record<string, unknown>) => ({
    name: String(p.Name || ""),
    pid: Number(p.PID) || 0,
    workingSetMB: Number(p.WorkingSetMB) || 0,
    privateMB: Number(p.PrivateMB) || 0,
    virtualMB: Number(p.VirtualMB) || 0,
    handleCount: Number(p.HandleCount) || 0,
    threadCount: Number(p.ThreadCount) || 0,
    cpuSeconds: Number(p.CPUSeconds) || 0,
    suspectedLeak: Boolean(p.SuspectedLeak),
    reason: String(p.Reason || ""),
  }));

  const suspectedCount = processes.filter((p) => p.suspectedLeak).length;
  const totalMemoryUsedGB = processes.reduce((sum, p) => sum + p.workingSetMB, 0) / 1024;

  // Build recommendations
  const recommendations: string[] = [];
  const suspected = processes.filter((p) => p.suspectedLeak);

  if (suspected.length > 0) {
    for (const proc of suspected.slice(0, 5)) {
      recommendations.push(
        `⚠️ ${proc.name} (PID ${proc.pid}): ${proc.reason}. Consider restarting this process.`
      );
    }
  }

  const handleHogs = processes.filter((p) => p.handleCount > 3000 && !p.suspectedLeak);
  if (handleHogs.length > 0) {
    recommendations.push(
      `${handleHogs.length} process(es) with high handle counts (>3000). Monitor for handle leaks over time.`
    );
  }

  if (suspectedCount === 0) {
    recommendations.push("No obvious memory leaks detected. All processes appear to be within normal bounds.");
  }

  // Build summary
  const summaryLines = [
    `Memory Analysis: ${processes.length} high-memory processes (>100MB) | ${suspectedCount} suspected leak(s)`,
    `Total memory by top processes: ${totalMemoryUsedGB.toFixed(1)}GB`,
    "",
    ...processes.slice(0, 10).map((p) => {
      const flag = p.suspectedLeak ? "⚠️" : "  ";
      return `${flag} ${p.name} (PID ${p.pid}) — WS: ${p.workingSetMB}MB | Private: ${p.privateMB}MB | Handles: ${p.handleCount}`;
    }),
  ];

  return {
    processes,
    suspectedCount,
    totalMemoryUsedGB,
    summary: summaryLines.join("\n"),
    recommendations,
  };
}
