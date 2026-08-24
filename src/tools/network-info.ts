import { runPowerShell } from "../powershell.js";

interface NetworkAdapter {
  name: string;
  status: string;
  ipv4: string | null;
  ipv6: string | null;
  mac: string;
  speed: string;
  type: string;
}

interface NetworkInfoResult {
  adapters: NetworkAdapter[];
  dns: string[];
  gateway: string | null;
  publicIp: string | null;
  summary: string;
  recommendations: string[];
}

export async function networkInfo(): Promise<NetworkInfoResult> {
  // Get network adapter info, DNS, and gateway in parallel
  const adapterCommand = `Get-NetAdapter | Where-Object { $_.Status -eq 'Up' -or $_.Status -eq 'Disconnected' } | ForEach-Object {
    $ip = Get-NetIPAddress -InterfaceIndex $_.ifIndex -ErrorAction SilentlyContinue
    $ipv4 = ($ip | Where-Object { $_.AddressFamily -eq 'IPv4' -and $_.IPAddress -ne '127.0.0.1' }).IPAddress
    $ipv6 = ($ip | Where-Object { $_.AddressFamily -eq 'IPv6' -and $_.IPAddress -notlike 'fe80*' }).IPAddress
    [PSCustomObject]@{
      Name = $_.Name
      Status = $_.Status
      IPv4 = if($ipv4) { $ipv4 } else { $null }
      IPv6 = if($ipv6) { $ipv6 } else { $null }
      MAC = $_.MacAddress
      Speed = if($_.LinkSpeed) { $_.LinkSpeed } else { "Unknown" }
      Type = $_.InterfaceDescription
    }
  }`;

  const dnsCommand = `(Get-DnsClientServerAddress -AddressFamily IPv4 | Where-Object { $_.ServerAddresses.Count -gt 0 } | Select-Object -First 1).ServerAddresses`;

  const gatewayCommand = `(Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue | Select-Object -First 1).NextHop`;

  const [adapterResult, dnsResult, gatewayResult] = await Promise.all([
    runPowerShell(adapterCommand),
    runPowerShell(dnsCommand),
    runPowerShell(gatewayCommand, { parseJson: false }),
  ]);

  if (!adapterResult.success) {
    throw new Error(`Failed to get network adapter info: ${adapterResult.error}`);
  }

  // Parse adapters
  const rawAdapters = Array.isArray(adapterResult.data)
    ? adapterResult.data
    : adapterResult.data
      ? [adapterResult.data]
      : [];

  const adapters: NetworkAdapter[] = rawAdapters.map((a: Record<string, unknown>) => ({
    name: String(a.Name || "Unknown"),
    status: String(a.Status || "Unknown"),
    ipv4: a.IPv4 ? String(a.IPv4) : null,
    ipv6: a.IPv6 ? String(a.IPv6) : null,
    mac: String(a.MAC || ""),
    speed: String(a.Speed || "Unknown"),
    type: String(a.Type || ""),
  }));

  // Parse DNS
  const dns: string[] = [];
  if (dnsResult.success && dnsResult.data) {
    if (Array.isArray(dnsResult.data)) {
      dns.push(...dnsResult.data.map(String));
    } else {
      dns.push(String(dnsResult.data));
    }
  }

  // Parse gateway
  const gateway = gatewayResult.success && gatewayResult.data
    ? String(gatewayResult.data).trim()
    : null;

  // Try to detect public IP (with short timeout to not slow things down)
  let publicIp: string | null = null;
  try {
    const publicIpResult = await runPowerShell(
      `(Invoke-WebRequest -Uri "https://api.ipify.org" -TimeoutSec 3 -UseBasicParsing).Content`,
      { parseJson: false, timeout: 5000 }
    );
    if (publicIpResult.success && publicIpResult.data) {
      publicIp = String(publicIpResult.data).trim();
    }
  } catch {
    // Public IP check is best-effort
  }

  // Build recommendations
  const recommendations: string[] = [];
  const activeAdapters = adapters.filter((a) => a.status === "Up");
  const disconnected = adapters.filter((a) => a.status === "Disconnected");

  if (activeAdapters.length === 0) {
    recommendations.push("⚠️ No active network adapters found. Check physical connections and adapter settings.");
  }

  if (activeAdapters.length > 1) {
    recommendations.push(
      `Multiple active adapters detected (${activeAdapters.map((a) => a.name).join(", ")}). ` +
        `This can cause routing issues if not intentional (e.g., VPN + Wi-Fi).`
    );
  }

  if (disconnected.length > 0) {
    recommendations.push(
      `${disconnected.length} adapter(s) disconnected: ${disconnected.map((a) => a.name).join(", ")}`
    );
  }

  // DNS recommendations
  const KNOWN_DNS: Record<string, string> = {
    "8.8.8.8": "Google DNS",
    "8.8.4.4": "Google DNS",
    "1.1.1.1": "Cloudflare DNS",
    "1.0.0.1": "Cloudflare DNS",
    "9.9.9.9": "Quad9 DNS",
    "208.67.222.222": "OpenDNS",
  };

  if (dns.length > 0) {
    const dnsInfo = dns.map((d) => KNOWN_DNS[d] ? `${d} (${KNOWN_DNS[d]})` : d);
    recommendations.push(`DNS servers: ${dnsInfo.join(", ")}`);
  } else {
    recommendations.push("⚠️ No DNS servers detected. Name resolution may not work.");
  }

  if (recommendations.length === 0) {
    recommendations.push("Network configuration looks healthy.");
  }

  // Build summary
  const summaryLines = [
    `Network Adapters (${activeAdapters.length} active):`,
    ...activeAdapters.map(
      (a) => `  - ${a.name}: ${a.ipv4 || "No IPv4"} | ${a.speed} | ${a.type}`
    ),
    "",
    `Gateway: ${gateway || "Not detected"}`,
    `DNS: ${dns.join(", ") || "Not detected"}`,
    publicIp ? `Public IP: ${publicIp}` : "Public IP: Could not determine",
  ];

  return {
    adapters,
    dns,
    gateway,
    publicIp,
    summary: summaryLines.join("\n"),
    recommendations,
  };
}
