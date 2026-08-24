import { runPowerShell } from "../powershell.js";

interface ProcessInfo {
  name: string;
  pid: number;
  cpuSeconds: number;
  memoryMB: number;
  path: string | null;
}

interface TopProcessesResult {
  byMemory: ProcessInfo[];
  byCpu: ProcessInfo[];
  summary: string;
  recommendations: string[];
}

// Known resource hogs that are typically safe to close or restart
const KNOWN_HOGS: Record<string, string> = {
  "chrome": "Google Chrome — try closing unused tabs or use a tab suspender extension",
  "msedge": "Microsoft Edge — try closing unused tabs",
  "firefox": "Firefox — try closing unused tabs or restarting the browser",
  "teams": "Microsoft Teams — known memory hog. Restart it if it's using over 1GB",
  "slack": "Slack — can accumulate memory over time. Restart to free memory",
  "discord": "Discord — restart if using excessive memory",
  "electron": "Electron app — many apps use this framework and can be memory-heavy",
  "code": "VS Code — close unused workspace windows or disable heavy extensions",
  "devenv": "Visual Studio — large IDE, memory usage is expected but restart if excessive",
  "docker": "Docker Desktop — containers may be consuming resources. Check running containers",
  "vmware": "VMware — VMs consume dedicated memory. Pause/stop unused VMs",
  "vmmem": "WSL/Hyper-V VM memory — your Linux subsystem or VM is using this RAM. Shut down WSL with 'wsl --shutdown' if not needed",
  "adobecef": "Adobe Creative Cloud background process — can safely be killed if you're not using Adobe apps",
  "adobeipcbroker": "Adobe IPC Broker — background Adobe service, often unnecessary",
};

export async function topProcesses(params?: { count?: number }): Promise<TopProcessesResult> {
  const count = params?.count || 10;

  // Get top processes by memory (WorkingSet64)
  const memCommand = `Get-Process | Where-Object { $_.WorkingSet64 -gt 0 } | Sort-Object WorkingSet64 -Descending | Select-Object -First ${count} -Property Name, Id, CPU, WorkingSet64, Path | ForEach-Object { [PSCustomObject]@{ Name = $_.Name; PID = $_.Id; CPUSeconds = [math]::Round($_.CPU, 1); MemoryMB = [math]::Round($_.WorkingSet64 / 1MB, 1); Path = $_.Path } }`;

  // Get top processes by CPU time
  const cpuCommand = `Get-Process | Where-Object { $_.CPU -gt 0 } | Sort-Object CPU -Descending | Select-Object -First ${count} -Property Name, Id, CPU, WorkingSet64, Path | ForEach-Object { [PSCustomObject]@{ Name = $_.Name; PID = $_.Id; CPUSeconds = [math]::Round($_.CPU, 1); MemoryMB = [math]::Round($_.WorkingSet64 / 1MB, 1); Path = $_.Path } }`;

  const [memResult, cpuResult] = await Promise.all([
    runPowerShell(memCommand),
    runPowerShell(cpuCommand),
  ]);

  if (!memResult.success) {
    throw new Error(`Failed to get process memory data: ${memResult.error}`);
  }
  if (!cpuResult.success) {
    throw new Error(`Failed to get process CPU data: ${cpuResult.error}`);
  }

  const parseProcesses = (data: unknown): ProcessInfo[] => {
    if (!data) return [];
    const arr = Array.isArray(data) ? data : [data];
    return arr.map((p: Record<string, unknown>) => ({
      name: String(p.Name || "Unknown"),
      pid: Number(p.PID) || 0,
      cpuSeconds: Number(p.CPUSeconds) || 0,
      memoryMB: Number(p.MemoryMB) || 0,
      path: p.Path ? String(p.Path) : null,
    }));
  };

  const byMemory = parseProcesses(memResult.data);
  const byCpu = parseProcesses(cpuResult.data);

  // Build recommendations
  const recommendations: string[] = [];
  const flagged = new Set<string>();

  for (const proc of byMemory) {
    const key = proc.name.toLowerCase();
    if (KNOWN_HOGS[key] && !flagged.has(key)) {
      if (proc.memoryMB > 500) {
        recommendations.push(`${proc.name} (PID ${proc.pid}) is using ${proc.memoryMB}MB — ${KNOWN_HOGS[key]}`);
        flagged.add(key);
      }
    }
  }

  // Flag any single process using more than 4GB
  for (const proc of byMemory) {
    if (proc.memoryMB > 4096 && !flagged.has(proc.name.toLowerCase())) {
      recommendations.push(
        `${proc.name} (PID ${proc.pid}) is using ${(proc.memoryMB / 1024).toFixed(1)}GB of RAM. This is unusually high — consider restarting it.`
      );
      flagged.add(proc.name.toLowerCase());
    }
  }

  if (recommendations.length === 0) {
    recommendations.push("No obvious resource hogs detected. System processes look normal.");
  }

  // Build summary
  const totalMemTop5 = byMemory.slice(0, 5).reduce((sum, p) => sum + p.memoryMB, 0);
  const summaryLines = [
    `Top ${count} processes by memory usage:`,
    ...byMemory.slice(0, 5).map((p, i) => `  ${i + 1}. ${p.name} (PID ${p.pid}) — ${p.memoryMB}MB RAM, ${p.cpuSeconds}s CPU`),
    "",
    `Top ${count} processes by CPU time:`,
    ...byCpu.slice(0, 5).map((p, i) => `  ${i + 1}. ${p.name} (PID ${p.pid}) — ${p.cpuSeconds}s CPU, ${p.memoryMB}MB RAM`),
    "",
    `Top 5 memory consumers total: ${(totalMemTop5 / 1024).toFixed(1)}GB`,
  ];

  return {
    byMemory,
    byCpu,
    summary: summaryLines.join("\n"),
    recommendations,
  };
}
