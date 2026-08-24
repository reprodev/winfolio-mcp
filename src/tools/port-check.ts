import { runPowerShell } from "../powershell.js";

interface PortInfo {
  port: number;
  protocol: string;
  state: string;
  pid: number;
  processName: string;
  processPath: string | null;
}

interface PortCheckResult {
  ports: PortInfo[];
  summary: string;
  recommendations: string[];
}

// Common dev ports and what typically uses them
const COMMON_PORTS: Record<number, string> = {
  80: "HTTP web server",
  443: "HTTPS web server",
  3000: "React/Node.js dev server",
  3001: "React/Node.js alternate dev server",
  4200: "Angular dev server",
  5000: "Flask / ASP.NET dev server",
  5173: "Vite dev server",
  5174: "Vite alternate dev server",
  5432: "PostgreSQL",
  3306: "MySQL",
  6379: "Redis",
  8080: "HTTP alt / Java dev server",
  8081: "HTTP alt / Metro bundler (React Native)",
  8443: "HTTPS alt",
  8888: "Jupyter Notebook",
  9000: "PHP-FPM / SonarQube",
  9090: "Prometheus",
  27017: "MongoDB",
};

export async function portCheck(params?: { port?: number }): Promise<PortCheckResult> {
  const specificPort = params?.port;

  let command: string;
  if (specificPort) {
    command = `Get-NetTCPConnection -State Listen -LocalPort ${specificPort} -ErrorAction SilentlyContinue | ForEach-Object { $proc = Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue; [PSCustomObject]@{ Port = $_.LocalPort; Protocol = 'TCP'; State = $_.State; PID = $_.OwningProcess; ProcessName = if ($proc) { $proc.Name } else { 'Unknown' }; ProcessPath = if ($proc) { $proc.Path } else { $null } } }`;
  } else {
    command = `Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Sort-Object LocalPort | ForEach-Object { $proc = Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue; [PSCustomObject]@{ Port = $_.LocalPort; Protocol = 'TCP'; State = $_.State; PID = $_.OwningProcess; ProcessName = if ($proc) { $proc.Name } else { 'Unknown' }; ProcessPath = if ($proc) { $proc.Path } else { $null } } }`;
  }

  const result = await runPowerShell(command);

  if (!result.success) {
    throw new Error(`Failed to get port data: ${result.error}`);
  }

  // Parse results
  let ports: PortInfo[] = [];
  if (result.data) {
    const raw = Array.isArray(result.data) ? result.data : [result.data];
    ports = raw.map((p: Record<string, unknown>) => ({
      port: Number(p.Port) || 0,
      protocol: String(p.Protocol || "TCP"),
      state: String(p.State || "Listen"),
      pid: Number(p.PID) || 0,
      processName: String(p.ProcessName || "Unknown"),
      processPath: p.ProcessPath ? String(p.ProcessPath) : null,
    }));

    // Deduplicate by port (same port can show multiple times for different interfaces)
    const seen = new Map<number, PortInfo>();
    for (const p of ports) {
      if (!seen.has(p.port)) {
        seen.set(p.port, p);
      }
    }
    ports = Array.from(seen.values());
  }

  // Build recommendations
  const recommendations: string[] = [];

  if (specificPort) {
    if (ports.length === 0) {
      recommendations.push(`Port ${specificPort} is free — nothing is listening on it. You can safely start a service there.`);
    } else {
      const p = ports[0];
      const knownUse = COMMON_PORTS[specificPort] || "custom service";
      recommendations.push(
        `Port ${specificPort} is in use by ${p.processName} (PID ${p.pid}). Common use for this port: ${knownUse}. Kill the process or choose a different port.`
      );
    }
  } else {
    // Check for common dev port conflicts
    const devPorts = [3000, 3001, 4200, 5000, 5173, 8080, 8081];
    const occupiedDevPorts = ports.filter((p) => devPorts.includes(p.port));

    if (occupiedDevPorts.length > 0) {
      for (const p of occupiedDevPorts) {
        const knownUse = COMMON_PORTS[p.port] || "";
        recommendations.push(
          `Dev port ${p.port} is occupied by ${p.processName} (PID ${p.pid})${knownUse ? ` — typically used for: ${knownUse}` : ""}. If your dev server won't start, this is likely why.`
        );
      }
    }

    // Check for unusual high port counts from same process
    const processPortCounts = new Map<string, number>();
    for (const p of ports) {
      processPortCounts.set(p.processName, (processPortCounts.get(p.processName) || 0) + 1);
    }
    for (const [name, count] of processPortCounts) {
      if (count > 10 && name !== "svchost" && name !== "System") {
        recommendations.push(
          `${name} is listening on ${count} ports — this is unusual and may indicate a misconfiguration or resource leak.`
        );
      }
    }

    if (recommendations.length === 0) {
      recommendations.push("No port conflicts detected on common development ports.");
    }
  }

  // Build summary
  const summaryLines: string[] = [];
  if (specificPort) {
    if (ports.length === 0) {
      summaryLines.push(`Port ${specificPort}: FREE (not in use)`);
    } else {
      summaryLines.push(`Port ${specificPort}: IN USE`);
      summaryLines.push(`  Process: ${ports[0].processName} (PID ${ports[0].pid})`);
      if (ports[0].processPath) {
        summaryLines.push(`  Path: ${ports[0].processPath}`);
      }
    }
  } else {
    summaryLines.push(`Total listening ports: ${ports.length}`);
    summaryLines.push("");
    summaryLines.push("Notable ports:");
    const notable = ports.filter((p) => COMMON_PORTS[p.port] || p.port < 10000);
    for (const p of notable.slice(0, 20)) {
      const desc = COMMON_PORTS[p.port] ? ` (${COMMON_PORTS[p.port]})` : "";
      summaryLines.push(`  :${p.port}${desc} — ${p.processName} (PID ${p.pid})`);
    }
    if (notable.length > 20) {
      summaryLines.push(`  ... and ${notable.length - 20} more`);
    }
  }

  return {
    ports,
    summary: summaryLines.join("\n"),
    recommendations,
  };
}
