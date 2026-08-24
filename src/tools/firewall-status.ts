import { runPowerShell } from "../powershell.js";

interface FirewallProfile {
  name: string;
  enabled: boolean;
  defaultInbound: string;
  defaultOutbound: string;
}

interface RecentBlock {
  time: string;
  direction: string;
  protocol: string;
  sourceIp: string;
  destPort: number;
}

interface FirewallStatusResult {
  profiles: FirewallProfile[];
  allEnabled: boolean;
  rulesCount: { total: number; enabled: number; inbound: number; outbound: number };
  recentBlocks: RecentBlock[];
  summary: string;
  recommendations: string[];
}

export async function firewallStatus(): Promise<FirewallStatusResult> {
  // Get firewall profile status
  const profileCommand = `Get-NetFirewallProfile | ForEach-Object {
    [PSCustomObject]@{
      Name = $_.Name
      Enabled = $_.Enabled
      DefaultInbound = $_.DefaultInboundAction.ToString()
      DefaultOutbound = $_.DefaultOutboundAction.ToString()
    }
  }`;

  // Get rules count
  const rulesCommand = `$rules = Get-NetFirewallRule -ErrorAction SilentlyContinue
  [PSCustomObject]@{
    Total = $rules.Count
    Enabled = ($rules | Where-Object { $_.Enabled -eq 'True' }).Count
    Inbound = ($rules | Where-Object { $_.Direction -eq 'Inbound' }).Count
    Outbound = ($rules | Where-Object { $_.Direction -eq 'Outbound' }).Count
  }`;

  // Get recent firewall blocks from Security event log (Event ID 5157 = block)
  const blocksCommand = `Get-WinEvent -FilterHashtable @{LogName='Security'; Id=5157} -MaxEvents 10 -ErrorAction SilentlyContinue | ForEach-Object {
    $xml = [xml]$_.ToXml()
    $data = @{}
    $xml.Event.EventData.Data | ForEach-Object { $data[$_.Name] = $_.'#text' }
    [PSCustomObject]@{
      Time = $_.TimeCreated.ToString("yyyy-MM-dd HH:mm:ss")
      Direction = if($data.Direction -eq '%%14592') { "Inbound" } else { "Outbound" }
      Protocol = switch($data.Protocol) { 6 { "TCP" }; 17 { "UDP" }; default { $data.Protocol } }
      SourceIP = $data.SourceAddress
      DestPort = [int]$data.DestPort
    }
  }`;

  const [profileResult, rulesResult, blocksResult] = await Promise.all([
    runPowerShell(profileCommand),
    runPowerShell(rulesCommand, { timeout: 30000 }),
    runPowerShell(blocksCommand, { timeout: 10000 }),
  ]);

  if (!profileResult.success) {
    throw new Error(`Failed to get firewall status: ${profileResult.error}`);
  }

  // Parse profiles
  const rawProfiles = Array.isArray(profileResult.data)
    ? profileResult.data
    : profileResult.data ? [profileResult.data] : [];

  const profiles: FirewallProfile[] = rawProfiles.map((p: Record<string, unknown>) => ({
    name: String(p.Name || "Unknown"),
    enabled: Boolean(p.Enabled),
    defaultInbound: String(p.DefaultInbound || "Unknown"),
    defaultOutbound: String(p.DefaultOutbound || "Unknown"),
  }));

  const allEnabled = profiles.every((p) => p.enabled);

  // Parse rules count
  let rulesCount = { total: 0, enabled: 0, inbound: 0, outbound: 0 };
  if (rulesResult.success && rulesResult.data) {
    const rc = rulesResult.data as Record<string, unknown>;
    rulesCount = {
      total: Number(rc.Total) || 0,
      enabled: Number(rc.Enabled) || 0,
      inbound: Number(rc.Inbound) || 0,
      outbound: Number(rc.Outbound) || 0,
    };
  }

  // Parse recent blocks
  const recentBlocks: RecentBlock[] = [];
  if (blocksResult.success && blocksResult.data) {
    const rawBlocks = Array.isArray(blocksResult.data) ? blocksResult.data : [blocksResult.data];
    for (const b of rawBlocks) {
      const block = b as Record<string, unknown>;
      if (block.Time) {
        recentBlocks.push({
          time: String(block.Time),
          direction: String(block.Direction || "Unknown"),
          protocol: String(block.Protocol || "Unknown"),
          sourceIp: String(block.SourceIP || "Unknown"),
          destPort: Number(block.DestPort) || 0,
        });
      }
    }
  }

  // Build recommendations
  const recommendations: string[] = [];

  const disabledProfiles = profiles.filter((p) => !p.enabled);
  if (disabledProfiles.length > 0) {
    recommendations.push(
      `⚠️ Firewall DISABLED for: ${disabledProfiles.map((p) => p.name).join(", ")}. ` +
        `This leaves the system exposed. Re-enable with: Set-NetFirewallProfile -Profile ${disabledProfiles.map((p) => p.name).join(",")} -Enabled True`
    );
  }

  // Check for overly permissive outbound rules
  const permissiveOutbound = profiles.filter(
    (p) => p.enabled && p.defaultOutbound === "Allow"
  );
  if (permissiveOutbound.length > 0) {
    recommendations.push(
      "Default outbound action is 'Allow' — this is normal for most setups but means any program can make outbound connections."
    );
  }

  if (recentBlocks.length > 0) {
    const uniquePorts = [...new Set(recentBlocks.map((b) => b.destPort))];
    recommendations.push(
      `Recent firewall blocks on ports: ${uniquePorts.join(", ")}. This is normal defensive behavior.`
    );
  }

  if (rulesCount.total > 500) {
    recommendations.push(
      `${rulesCount.total} firewall rules configured (${rulesCount.enabled} enabled). High rule count can slow network. Review for stale rules.`
    );
  }

  if (allEnabled && recommendations.length === 0) {
    recommendations.push("Windows Firewall is properly configured and active on all profiles.");
  }

  // Build summary
  const summaryLines = [
    `Windows Firewall: ${allEnabled ? "✓ All profiles enabled" : "⚠️ Some profiles disabled"}`,
    "",
    "Profiles:",
    ...profiles.map(
      (p) => `  - ${p.name}: ${p.enabled ? "Enabled" : "DISABLED"} | Inbound: ${p.defaultInbound} | Outbound: ${p.defaultOutbound}`
    ),
    "",
    `Rules: ${rulesCount.total} total (${rulesCount.enabled} enabled) | ${rulesCount.inbound} inbound, ${rulesCount.outbound} outbound`,
  ];

  if (recentBlocks.length > 0) {
    summaryLines.push("", "Recent blocks:");
    for (const b of recentBlocks.slice(0, 5)) {
      summaryLines.push(`  - ${b.time} | ${b.direction} ${b.protocol} from ${b.sourceIp} → port ${b.destPort}`);
    }
  }

  return {
    profiles,
    allEnabled,
    rulesCount,
    recentBlocks,
    summary: summaryLines.join("\n"),
    recommendations,
  };
}
