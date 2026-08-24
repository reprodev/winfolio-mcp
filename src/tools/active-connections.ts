import { runPowerShell } from "../powershell.js";

interface Connection {
  localAddress: string;
  localPort: number;
  remoteAddress: string;
  remotePort: number;
  state: string;
  processName: string;
  pid: number;
}

interface ActiveConnectionsResult {
  connections: Connection[];
  totalCount: number;
  byProcess: { name: string; count: number }[];
  summary: string;
  recommendations: string[];
}

export async function activeConnections(params?: {
  state?: "established" | "listening" | "time_wait" | "all";
}): Promise<ActiveConnectionsResult> {
  const { state = "established" } = params || {};

  let stateFilter = "";
  switch (state) {
    case "established":
      stateFilter = "-State Established";
      break;
    case "listening":
      stateFilter = "-State Listen";
      break;
    case "time_wait":
      stateFilter = "-State TimeWait";
      break;
    case "all":
      stateFilter = "";
      break;
  }

  const command = `Get-NetTCPConnection ${stateFilter} -ErrorAction SilentlyContinue | ForEach-Object {
  $proc = Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue
  [PSCustomObject]@{
    LocalAddress = $_.LocalAddress
    LocalPort = $_.LocalPort
    RemoteAddress = $_.RemoteAddress
    RemotePort = $_.RemotePort
    State = $_.State.ToString()
    ProcessName = if($proc) { $proc.Name } else { "Unknown" }
    PID = $_.OwningProcess
  }
} | Sort-Object ProcessName, RemoteAddress | Select-Object -First 60`;

  const result = await runPowerShell(command, { timeout: 15000 });

  if (!result.success) {
    throw new Error(`Failed to get active connections: ${result.error}`);
  }

  const rawConns = Array.isArray(result.data) ? result.data : result.data ? [result.data] : [];

  const connections: Connection[] = rawConns.map((c: Record<string, unknown>) => ({
    localAddress: String(c.LocalAddress || ""),
    localPort: Number(c.LocalPort) || 0,
    remoteAddress: String(c.RemoteAddress || ""),
    remotePort: Number(c.RemotePort) || 0,
    state: String(c.State || ""),
    processName: String(c.ProcessName || "Unknown"),
    pid: Number(c.PID) || 0,
  }));

  // Group by process
  const processMap = new Map<string, number>();
  for (const conn of connections) {
    processMap.set(conn.processName, (processMap.get(conn.processName) || 0) + 1);
  }
  const byProcess = [...processMap.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count);

  // Build recommendations
  const recommendations: string[] = [];

  // Check for processes with many connections
  const manyConns = byProcess.filter((p) => p.count > 20);
  if (manyConns.length > 0) {
    for (const p of manyConns.slice(0, 3)) {
      recommendations.push(
        `${p.name} has ${p.count} active connections — ${p.count > 50 ? "unusually high, investigate" : "normal for browsers/services"}`
      );
    }
  }

  // Check for connections to unusual ports
  const unusualPorts = connections.filter(
    (c) => c.remotePort > 0 && c.remotePort !== 80 && c.remotePort !== 443 && c.remotePort !== 53 && c.state === "Established"
  );
  if (unusualPorts.length > connections.length * 0.5 && connections.length > 10) {
    recommendations.push(
      "Many connections on non-standard ports. This is normal for games, P2P, or dev servers — but investigate if unexpected."
    );
  }

  if (connections.length === 0) {
    recommendations.push(`No ${state} connections found.`);
  }

  if (recommendations.length === 0) {
    recommendations.push("Network connections look normal. No suspicious patterns detected.");
  }

  // Build summary
  const summaryLines = [
    `Active Connections (${state}): ${connections.length} total | ${byProcess.length} process(es)`,
    "",
    "By process:",
    ...byProcess.slice(0, 10).map((p) => `  - ${p.name}: ${p.count} connection(s)`),
    "",
    "Connections:",
    ...connections.slice(0, 20).map((c) => {
      return `  ${c.processName.padEnd(15)} ${c.localAddress}:${c.localPort} → ${c.remoteAddress}:${c.remotePort} [${c.state}]`;
    }),
  ];

  if (connections.length > 20) {
    summaryLines.push(`  ... and ${connections.length - 20} more`);
  }

  return {
    connections,
    totalCount: connections.length,
    byProcess,
    summary: summaryLines.join("\n"),
    recommendations,
  };
}
