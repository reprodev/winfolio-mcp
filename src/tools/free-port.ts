import { runPowerShell } from "../powershell.js";

interface FreePortResult {
  port: number;
  processName: string;
  pid: number;
  killed: boolean;
  summary: string;
  recommendations: string[];
}

// Well-known ports and what typically uses them
const KNOWN_PORTS: Record<number, string> = {
  80: "HTTP (IIS, Apache, nginx)",
  443: "HTTPS (IIS, Apache, nginx)",
  3000: "Node.js dev server (React, Next.js, Express)",
  3001: "Node.js dev server (alternate)",
  4200: "Angular dev server",
  5000: "ASP.NET / Python Flask",
  5173: "Vite dev server",
  5174: "Vite dev server (alternate)",
  8000: "Python Django / PHP built-in server",
  8080: "HTTP alternate (Tomcat, Spring Boot, proxy)",
  8443: "HTTPS alternate",
  8888: "Jupyter Notebook",
  9000: "PHP-FPM / SonarQube",
  27017: "MongoDB",
  5432: "PostgreSQL",
  3306: "MySQL",
  6379: "Redis",
  1433: "SQL Server",
};

export async function freePort(params: { port: number; force?: boolean }): Promise<FreePortResult> {
  const { port, force = false } = params;

  if (!port || port < 1 || port > 65535) {
    throw new Error("Port must be a number between 1 and 65535.");
  }

  // Find what's using the port
  const findCommand = `Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1 OwningProcess | ForEach-Object { $proc = Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue; [PSCustomObject]@{ PID = $_.OwningProcess; Name = if($proc) { $proc.Name } else { "Unknown" }; Path = if($proc) { $proc.Path } else { $null }; MemoryMB = if($proc) { [math]::Round($proc.WorkingSet64 / 1MB, 1) } else { 0 } } }`;

  const findResult = await runPowerShell(findCommand);

  if (!findResult.success) {
    throw new Error(`Failed to check port ${port}: ${findResult.error}`);
  }

  if (!findResult.data) {
    // Nothing is using this port
    return {
      port,
      processName: "",
      pid: 0,
      killed: false,
      summary: `Port ${port} is already free — nothing is listening on it.`,
      recommendations: ["Port is available for use. Start your server normally."],
    };
  }

  const processInfo = findResult.data as Record<string, unknown>;
  const pid = Number(processInfo.PID);
  const processName = String(processInfo.Name || "Unknown");
  const memoryMB = Number(processInfo.MemoryMB) || 0;

  // Safety: don't kill system process (PID 4) or System Idle (PID 0)
  if (pid <= 4) {
    throw new Error(
      `Port ${port} is held by the System process (PID ${pid}). ` +
        `This cannot be freed without rebooting or stopping the Windows service that opened it.`
    );
  }

  // Kill the process
  const forceFlag = force ? " -Force" : "";
  const killCommand = `Stop-Process -Id ${pid}${forceFlag} -ErrorAction Stop; Write-Output "killed"`;

  const killResult = await runPowerShell(killCommand, { parseJson: false });

  if (!killResult.success) {
    throw new Error(
      `Found '${processName}' (PID ${pid}) on port ${port} but failed to kill it: ${killResult.error}. ` +
        `Try with force=true or run WinFolio as Administrator.`
    );
  }

  // Verify port is now free
  const verifyCommand = `$conn = Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue; if ($conn) { "still-in-use" } else { "free" }`;
  const verifyResult = await runPowerShell(verifyCommand, { parseJson: false });
  const isFree = verifyResult.success && String(verifyResult.data).trim() === "free";

  // Build recommendations
  const recommendations: string[] = [];
  const portInfo = KNOWN_PORTS[port];

  if (portInfo) {
    recommendations.push(`Port ${port} is commonly used for: ${portInfo}`);
  }

  if (!isFree) {
    recommendations.push(
      `⚠️ Port ${port} may still be in TIME_WAIT state. Wait a few seconds or use a different port.`
    );
  } else {
    recommendations.push(`Port ${port} is now free and ready for use.`);
  }

  if (processName.toLowerCase() === "node" || processName.toLowerCase() === "node.exe") {
    recommendations.push(
      "Killed a Node.js process. If it was a dev server, it may restart if a file watcher is running."
    );
  }

  const summary = [
    `✓ Freed port ${port} by killing '${processName}' (PID ${pid})`,
    `  Memory freed: ~${memoryMB}MB`,
    isFree ? "  Port is now available" : "  ⚠️ Port may need a few seconds to fully release",
  ].join("\n");

  return {
    port,
    processName,
    pid,
    killed: true,
    summary,
    recommendations,
  };
}
