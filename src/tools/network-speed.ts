import { runPowerShell } from "../powershell.js";

interface AdapterSpeed {
  name: string;
  linkSpeedMbps: number;
  receivedGB: number;
  sentGB: number;
  status: string;
}

interface NetworkSpeedResult {
  adapters: AdapterSpeed[];
  maxLinkSpeed: number;
  summary: string;
  recommendations: string[];
}

export async function networkSpeed(): Promise<NetworkSpeedResult> {
  const command = `Get-NetAdapter -ErrorAction SilentlyContinue | Where-Object { $_.Status -eq 'Up' } | ForEach-Object {
  $stats = Get-NetAdapterStatistics -Name $_.Name -ErrorAction SilentlyContinue
  $linkMbps = 0
  if ($_.LinkSpeed -match "([\\d.]+)\\s*(Gbps|Mbps|Kbps)") {
    $val = [double]$Matches[1]
    switch($Matches[2]) {
      "Gbps" { $linkMbps = $val * 1000 }
      "Mbps" { $linkMbps = $val }
      "Kbps" { $linkMbps = $val / 1000 }
    }
  }

  [PSCustomObject]@{
    Name = $_.Name
    LinkSpeedMbps = $linkMbps
    ReceivedGB = if($stats) { [math]::Round($stats.ReceivedBytes / 1GB, 2) } else { 0 }
    SentGB = if($stats) { [math]::Round($stats.SentBytes / 1GB, 2) } else { 0 }
    Status = $_.MediaConnectionState
  }
}`;

  const result = await runPowerShell(command, { timeout: 10000 });
  if (!result.success) throw new Error(`Failed to get network speed info: ${result.error}`);

  const rawAdapters = Array.isArray(result.data) ? result.data : result.data ? [result.data] : [];

  const adapters: AdapterSpeed[] = rawAdapters.map((a: Record<string, unknown>) => ({
    name: String(a.Name || ""),
    linkSpeedMbps: Number(a.LinkSpeedMbps) || 0,
    receivedGB: Number(a.ReceivedGB) || 0,
    sentGB: Number(a.SentGB) || 0,
    status: String(a.Status || "Unknown"),
  }));

  const maxLinkSpeed = Math.max(...adapters.map((a) => a.linkSpeedMbps), 0);

  const recommendations: string[] = [];

  for (const adapter of adapters) {
    if (adapter.linkSpeedMbps < 100 && adapter.name.toLowerCase().includes("ethernet")) {
      recommendations.push(`⚠️ ${adapter.name} is connected at ${adapter.linkSpeedMbps}Mbps — check cable (Cat5e/Cat6 needed for Gigabit).`);
    }
    if (adapter.linkSpeedMbps >= 1000) {
      recommendations.push(`${adapter.name}: Gigabit link (${adapter.linkSpeedMbps}Mbps) — optimal.`);
    }
  }

  const wifiAdapter = adapters.find((a) => a.name.toLowerCase().includes("wi-fi") || a.name.toLowerCase().includes("wireless"));
  if (wifiAdapter && wifiAdapter.linkSpeedMbps < 100) {
    recommendations.push(`WiFi link speed is ${wifiAdapter.linkSpeedMbps}Mbps — consider moving closer to router or switching to 5GHz band.`);
  }

  if (adapters.length === 0) {
    recommendations.push("No active network adapters detected.");
  }

  if (recommendations.length === 0) {
    recommendations.push("Network link speeds look healthy.");
  }

  return {
    adapters,
    maxLinkSpeed,
    summary: [
      `Network Speed: ${adapters.length} active adapter(s) | Max link: ${maxLinkSpeed >= 1000 ? (maxLinkSpeed / 1000).toFixed(0) + " Gbps" : maxLinkSpeed + " Mbps"}`,
      "",
      ...adapters.map((a) => {
        const speed = a.linkSpeedMbps >= 1000 ? `${(a.linkSpeedMbps / 1000).toFixed(1)} Gbps` : `${a.linkSpeedMbps} Mbps`;
        return `  - ${a.name}: ${speed} | Rx: ${a.receivedGB}GB | Tx: ${a.sentGB}GB`;
      }),
    ].join("\n"),
    recommendations,
  };
}
