import { runPowerShell } from "../powershell.js";

interface KillProcessResult {
  killed: boolean;
  processName: string;
  pid: number;
  memoryFreedMB: number;
  summary: string;
  recommendations: string[];
}

// Processes that should never be killed
const PROTECTED_PROCESSES = new Set([
  "system",
  "smss",
  "csrss",
  "wininit",
  "services",
  "lsass",
  "svchost",
  "winlogon",
  "dwm",
  "explorer",
  "registry",
  "ntoskrnl",
  "memory compression",
]);

export async function killProcess(params: {
  pid?: number;
  name?: string;
  force?: boolean;
}): Promise<KillProcessResult> {
  const { pid, name, force = false } = params;

  if (!pid && !name) {
    throw new Error("Either 'pid' or 'name' must be provided to identify the process to kill.");
  }

  // First, get info about the target process before killing it
  let infoCommand: string;
  if (pid) {
    infoCommand = `Get-Process -Id ${pid} -ErrorAction Stop | Select-Object Name, Id, WorkingSet64 | ForEach-Object { [PSCustomObject]@{ Name = $_.Name; PID = $_.Id; MemoryMB = [math]::Round($_.WorkingSet64 / 1MB, 1) } }`;
  } else {
    infoCommand = `Get-Process -Name "${name}" -ErrorAction Stop | Select-Object Name, Id, WorkingSet64 | ForEach-Object { [PSCustomObject]@{ Name = $_.Name; PID = $_.Id; MemoryMB = [math]::Round($_.WorkingSet64 / 1MB, 1) } }`;
  }

  const infoResult = await runPowerShell(infoCommand);

  if (!infoResult.success) {
    throw new Error(`Process not found: ${infoResult.error}`);
  }

  // Parse process info (could be single object or array if multiple match by name)
  const processes = Array.isArray(infoResult.data) ? infoResult.data : [infoResult.data];
  const target = processes[0] as Record<string, unknown>;

  if (!target) {
    throw new Error("No matching process found.");
  }

  const processName = String(target.Name || "Unknown");
  const processPid = Number(target.PID);
  const memoryMB = Number(target.MemoryMB) || 0;

  // Safety check: don't kill protected system processes
  if (PROTECTED_PROCESSES.has(processName.toLowerCase())) {
    throw new Error(
      `Refusing to kill '${processName}' (PID ${processPid}) — this is a critical Windows system process. ` +
        `Killing it would crash or destabilize the system.`
    );
  }

  // Kill the process
  const forceFlag = force ? " -Force" : "";
  let killCommand: string;
  if (pid) {
    killCommand = `Stop-Process -Id ${pid}${forceFlag} -ErrorAction Stop; Write-Output "killed"`;
  } else {
    // When killing by name, kill only the first match (the one we showed info for)
    killCommand = `Stop-Process -Id ${processPid}${forceFlag} -ErrorAction Stop; Write-Output "killed"`;
  }

  const killResult = await runPowerShell(killCommand, { parseJson: false });

  if (!killResult.success) {
    throw new Error(`Failed to kill process '${processName}' (PID ${processPid}): ${killResult.error}`);
  }

  // Build recommendations
  const recommendations: string[] = [];

  if (processes.length > 1) {
    recommendations.push(
      `Note: ${processes.length} processes matched the name '${name}'. Only the first (PID ${processPid}) was killed. ` +
        `Use the 'pid' parameter to target specific instances.`
    );
  }

  if (memoryMB > 1024) {
    recommendations.push(
      `Freed ${(memoryMB / 1024).toFixed(1)}GB of RAM. If this process keeps consuming excessive memory, consider reinstalling or updating it.`
    );
  }

  if (processName.toLowerCase() === "code" || processName.toLowerCase() === "msedge" || processName.toLowerCase() === "chrome") {
    recommendations.push(
      `'${processName}' may restart automatically or have multiple instances. Check with top_processes if memory usage is still high.`
    );
  }

  if (recommendations.length === 0) {
    recommendations.push("Process terminated successfully. Monitor with top_processes to confirm it stays down.");
  }

  const summary = [
    `✓ Killed process '${processName}' (PID ${processPid})`,
    `  Memory freed: ~${memoryMB}MB`,
    force ? "  (Force kill used — process was terminated immediately)" : "",
  ]
    .filter(Boolean)
    .join("\n");

  return {
    killed: true,
    processName,
    pid: processPid,
    memoryFreedMB: memoryMB,
    summary,
    recommendations,
  };
}
