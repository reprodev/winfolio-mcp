import { runPowerShell } from "../powershell.js";

interface VpnConnection {
  name: string;
  type: string;
  status: string;
  serverAddress: string;
  tunnelType: string;
  splitTunnel: boolean;
}

interface VpnStatusResult {
  connections: VpnConnection[];
  connectedCount: number;
  summary: string;
  recommendations: string[];
}

export async function vpnStatus(): Promise<VpnStatusResult> {
  const command = `$vpns = @()

# Get built-in Windows VPN connections
Get-VpnConnection -ErrorAction SilentlyContinue | ForEach-Object {
  $vpns += [PSCustomObject]@{
    Name = $_.Name
    Type = "Windows VPN"
    Status = $_.ConnectionStatus.ToString()
    ServerAddress = $_.ServerAddress
    TunnelType = $_.TunnelType.ToString()
    SplitTunnel = $_.SplitTunneling
  }
}

# Check for active VPN adapters (catches third-party VPNs like OpenVPN, WireGuard, etc.)
Get-NetAdapter -ErrorAction SilentlyContinue | Where-Object {
  $_.InterfaceDescription -match "TAP|TUN|VPN|WireGuard|Wintun|Cisco|Fortinet|GlobalProtect|Pulse|AnyConnect" -or
  $_.Name -match "VPN|WireGuard|OpenVPN|Tailscale"
} | ForEach-Object {
  $existing = $vpns | Where-Object { $_.Name -eq $_.Name }
  if (-not $existing) {
    $ip = (Get-NetIPAddress -InterfaceIndex $_.ifIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue).IPAddress
    $vpns += [PSCustomObject]@{
      Name = $_.Name
      Type = "Third-party (" + $_.InterfaceDescription + ")"
      Status = if($_.Status -eq 'Up') { "Connected" } else { "Disconnected" }
      ServerAddress = if($ip) { $ip } else { "" }
      TunnelType = $_.InterfaceDescription
      SplitTunnel = $false
    }
  }
}

# Check for RAS connections (dial-up style VPN)
$ras = rasdial 2>$null
if ($ras -and $ras -notmatch "No connections") {
  foreach ($line in $ras) {
    if ($line.Trim() -and $line -notmatch "Connected to|Command completed") {
      $existing = $vpns | Where-Object { $_.Name -eq $line.Trim() }
      if (-not $existing) {
        $vpns += [PSCustomObject]@{
          Name = $line.Trim()
          Type = "RAS"
          Status = "Connected"
          ServerAddress = ""
          TunnelType = "Unknown"
          SplitTunnel = $false
        }
      }
    }
  }
}

$vpns`;

  const result = await runPowerShell(command, { timeout: 10000 });
  if (!result.success) throw new Error(`Failed to get VPN status: ${result.error}`);

  const rawVpns = Array.isArray(result.data) ? result.data : result.data ? [result.data] : [];

  const connections: VpnConnection[] = rawVpns.map((v: Record<string, unknown>) => ({
    name: String(v.Name || ""),
    type: String(v.Type || "Unknown"),
    status: String(v.Status || "Disconnected"),
    serverAddress: String(v.ServerAddress || ""),
    tunnelType: String(v.TunnelType || ""),
    splitTunnel: Boolean(v.SplitTunnel),
  }));

  const connectedCount = connections.filter((c) => c.status === "Connected").length;

  const recommendations: string[] = [];

  if (connections.length === 0) {
    recommendations.push("No VPN connections configured or detected.");
  }

  const connected = connections.filter((c) => c.status === "Connected");
  if (connected.length > 0) {
    for (const vpn of connected) {
      if (!vpn.splitTunnel) {
        recommendations.push(`${vpn.name} is using full tunnel — all traffic routes through VPN. Internet may be slower.`);
      }
    }
  }

  if (connected.length > 1) {
    recommendations.push("Multiple VPNs connected simultaneously. This can cause routing conflicts.");
  }

  if (recommendations.length === 0) {
    recommendations.push("VPN configuration looks normal.");
  }

  return {
    connections,
    connectedCount,
    summary: [
      `VPN: ${connections.length} configured | ${connectedCount} connected`,
      "",
      ...connections.map((c) => {
        const icon = c.status === "Connected" ? "✓" : "○";
        return `  ${icon} ${c.name} [${c.type}] — ${c.status}${c.serverAddress ? " (" + c.serverAddress + ")" : ""}`;
      }),
    ].join("\n"),
    recommendations,
  };
}
