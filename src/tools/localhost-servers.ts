import { runPowerShell } from "../powershell.js";

interface LocalServer {
  port: number;
  processName: string;
  pid: number;
  description: string;
}

interface LocalhostServersResult {
  servers: LocalServer[];
  totalCount: number;
  summary: string;
  recommendations: string[];
}

// Common dev ports and what typically uses them
const PORT_MAP: Record<number, string> = {
  80: "HTTP (IIS/Apache/nginx)",
  443: "HTTPS",
  1433: "SQL Server",
  1521: "Oracle DB",
  2375: "Docker (unencrypted)",
  2376: "Docker (TLS)",
  3000: "Node.js (React/Express/Next.js)",
  3001: "Node.js (alternate)",
  3306: "MySQL/MariaDB",
  4200: "Angular CLI",
  4321: "Astro",
  5000: "ASP.NET / Flask",
  5001: "ASP.NET HTTPS",
  5173: "Vite",
  5174: "Vite (alternate)",
  5432: "PostgreSQL",
  5500: "Live Server (VS Code)",
  5555: "Android ADB",
  6379: "Redis",
  7890: "WinFolio HTTP",
  8000: "Django / PHP",
  8080: "HTTP Alt (Tomcat/Spring)",
  8081: "React Native Metro",
  8443: "HTTPS Alt",
  8787: "RStudio",
  8888: "Jupyter Notebook",
  9000: "PHP-FPM / SonarQube",
  9090: "Prometheus",
  9200: "Elasticsearch",
  9229: "Node.js Debugger",
  19000: "Expo",
  19006: "Expo Web",
  24678: "Vite HMR",
  27017: "MongoDB",
};

export async function localhostServers(): Promise<LocalhostServersResult> {
  const command = `Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |
  Where-Object { $_.LocalAddress -eq '0.0.0.0' -or $_.LocalAddress -eq '127.0.0.1' -or $_.LocalAddress -eq '::' -or $_.LocalAddress -eq '::1' } |
  Where-Object { $_.LocalPort -ge 80 -and $_.LocalPort -le 65535 } |
  Sort-Object LocalPort |
  ForEach-Object {
    $proc = Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue
    [PSCustomObject]@{
      Port = $_.LocalPort
      ProcessName = if($proc) { $proc.Name } else { "Unknown" }
      PID = $_.OwningProcess
    }
  } | Sort-Object Port -Unique`;

  const result = await runPowerShell(command, { timeout: 10000 });
  if (!result.success) throw new Error(`Failed to scan localhost servers: ${result.error}`);

  const rawServers = Array.isArray(result.data) ? result.data : result.data ? [result.data] : [];

  const servers: LocalServer[] = rawServers.map((s: Record<string, unknown>) => {
    const port = Number(s.Port) || 0;
    const processName = String(s.ProcessName || "Unknown");
    const description = PORT_MAP[port] || `Port ${port}`;
    return { port, processName, pid: Number(s.PID) || 0, description };
  });

  // Filter to dev-relevant ports (skip system services on very low ports)
  const devServers = servers.filter((s) => PORT_MAP[s.port] || s.port >= 3000);

  const recommendations: string[] = [];

  if (devServers.length === 0) {
    recommendations.push("No development servers detected on common ports.");
  }

  // Check for port conflicts (multiple things on adjacent ports of same service)
  const nodeServers = devServers.filter((s) => s.processName === "node");
  if (nodeServers.length > 3) {
    recommendations.push(`${nodeServers.length} Node.js processes listening — you may have leftover dev servers. Check with top_processes.`);
  }

  // Check for database servers
  const dbPorts = [3306, 5432, 27017, 6379, 1433, 9200];
  const runningDbs = devServers.filter((s) => dbPorts.includes(s.port));
  if (runningDbs.length > 0) {
    recommendations.push(`Database(s) running: ${runningDbs.map((s) => s.description).join(", ")}`);
  }

  if (recommendations.length === 0) {
    recommendations.push("Local development servers look normal.");
  }

  return {
    servers: devServers,
    totalCount: devServers.length,
    summary: [
      `Localhost Servers: ${devServers.length} listening on dev ports`,
      "",
      ...devServers.slice(0, 20).map((s) => `  :${s.port} — ${s.processName} (PID ${s.pid}) [${s.description}]`),
      devServers.length > 20 ? `  ... and ${devServers.length - 20} more` : "",
    ].filter(Boolean).join("\n"),
    recommendations,
  };
}
