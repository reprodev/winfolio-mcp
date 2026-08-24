import { runPowerShell } from "../powershell.js";

interface WifiNetwork {
  ssid: string;
  signal: number;
  security: string;
  channel: number;
  band: string;
  connected: boolean;
}

interface SavedProfile {
  name: string;
  security: string;
  autoConnect: boolean;
}

interface WifiNetworksResult {
  adapterPresent: boolean;
  connected: boolean;
  currentNetwork: string | null;
  visible: WifiNetwork[];
  savedProfiles: SavedProfile[];
  summary: string;
  recommendations: string[];
}

export async function wifiNetworks(): Promise<WifiNetworksResult> {
  // Check if WiFi adapter exists and scan visible networks
  const command = `$adapter = Get-NetAdapter -Name "Wi-Fi*" -ErrorAction SilentlyContinue | Where-Object { $_.Status -eq 'Up' }
if (-not $adapter) {
  $anyWifi = Get-NetAdapter | Where-Object { $_.InterfaceDescription -match "Wi-Fi|Wireless|WLAN" }
  [PSCustomObject]@{
    AdapterPresent = [bool]$anyWifi
    Connected = $false
    CurrentNetwork = $null
    Visible = @()
    Profiles = @()
  }
} else {
  # Get current connection
  $currentSSID = (netsh wlan show interfaces | Select-String "SSID\\s+:" | Select-Object -First 1) -replace ".*SSID\\s+:\\s+",""

  # Get visible networks
  $visible = @()
  $netshOutput = netsh wlan show networks mode=bssid 2>$null
  $currentEntry = $null

  foreach ($line in $netshOutput) {
    if ($line -match "^SSID \\d+ : (.+)") {
      if ($currentEntry) { $visible += $currentEntry }
      $currentEntry = [PSCustomObject]@{ SSID = $Matches[1].Trim(); Signal = 0; Security = ""; Channel = 0; Band = "" }
    }
    elseif ($currentEntry -and $line -match "Signal\\s+:\\s+(\\d+)%") {
      $currentEntry.Signal = [int]$Matches[1]
    }
    elseif ($currentEntry -and $line -match "Authentication\\s+:\\s+(.+)") {
      $currentEntry.Security = $Matches[1].Trim()
    }
    elseif ($currentEntry -and $line -match "Channel\\s+:\\s+(\\d+)") {
      $ch = [int]$Matches[1]
      $currentEntry.Channel = $ch
      $currentEntry.Band = if ($ch -gt 14) { "5GHz" } else { "2.4GHz" }
    }
  }
  if ($currentEntry) { $visible += $currentEntry }

  # Get saved profiles
  $profiles = @()
  $profileNames = (netsh wlan show profiles 2>$null) | Select-String "All User Profile\\s+:\\s+(.+)" | ForEach-Object { $_.Matches.Groups[1].Value.Trim() }
  foreach ($name in $profileNames | Select-Object -First 20) {
    $detail = netsh wlan show profile name="$name" 2>$null
    $sec = ($detail | Select-String "Authentication\\s+:\\s+(.+)" | Select-Object -First 1) -replace ".*:\\s+",""
    $auto = ($detail | Select-String "Connection mode\\s+:\\s+(.+)" | Select-Object -First 1) -replace ".*:\\s+",""
    $profiles += [PSCustomObject]@{
      Name = $name
      Security = $sec
      AutoConnect = ($auto -like "*auto*")
    }
  }

  [PSCustomObject]@{
    AdapterPresent = $true
    Connected = [bool]$currentSSID
    CurrentNetwork = if($currentSSID) { $currentSSID } else { $null }
    Visible = $visible | Where-Object { $_.SSID } | Select-Object -First 20
    Profiles = $profiles
  }
}`;

  const result = await runPowerShell(command, { timeout: 20000 });

  if (!result.success) {
    throw new Error(`Failed to get WiFi info: ${result.error}`);
  }

  const data = result.data as Record<string, unknown>;
  const adapterPresent = Boolean(data.AdapterPresent);
  const connected = Boolean(data.Connected);
  const currentNetwork = data.CurrentNetwork ? String(data.CurrentNetwork) : null;

  if (!adapterPresent) {
    return {
      adapterPresent: false,
      connected: false,
      currentNetwork: null,
      visible: [],
      savedProfiles: [],
      summary: "No WiFi adapter detected. This system uses wired connections only.",
      recommendations: ["No WiFi adapter found. If you expected one, check Device Manager for disabled wireless adapters."],
    };
  }

  // Parse visible networks
  const rawVisible = Array.isArray(data.Visible) ? data.Visible : data.Visible ? [data.Visible] : [];
  const visible: WifiNetwork[] = rawVisible.map((n: Record<string, unknown>) => ({
    ssid: String(n.SSID || ""),
    signal: Number(n.Signal) || 0,
    security: String(n.Security || "Open"),
    channel: Number(n.Channel) || 0,
    band: String(n.Band || ""),
    connected: String(n.SSID || "") === currentNetwork,
  }));

  // Parse saved profiles
  const rawProfiles = Array.isArray(data.Profiles) ? data.Profiles : data.Profiles ? [data.Profiles] : [];
  const savedProfiles: SavedProfile[] = rawProfiles.map((p: Record<string, unknown>) => ({
    name: String(p.Name || ""),
    security: String(p.Security || ""),
    autoConnect: Boolean(p.AutoConnect),
  }));

  // Build recommendations
  const recommendations: string[] = [];

  if (!connected) {
    recommendations.push("⚠️ WiFi adapter is present but not connected to any network.");
  }

  // Check signal strength of current network
  const currentVis = visible.find((n) => n.connected);
  if (currentVis && currentVis.signal < 50) {
    recommendations.push(
      `⚠️ Current WiFi signal is weak (${currentVis.signal}%). Consider moving closer to the router or using 2.4GHz for better range.`
    );
  }

  // Check for open networks
  const openNetworks = visible.filter((n) => n.security === "Open" || n.security === "");
  if (openNetworks.length > 0) {
    recommendations.push(
      `${openNetworks.length} open (unsecured) network(s) visible. Avoid connecting without a VPN.`
    );
  }

  // Check for too many saved profiles
  if (savedProfiles.length > 15) {
    recommendations.push(
      `${savedProfiles.length} saved WiFi profiles. Clean up old ones: 'netsh wlan delete profile name="<name>"'`
    );
  }

  // Band recommendation
  const fiveGHz = visible.filter((n) => n.band === "5GHz" && n.signal > 40);
  if (currentVis && currentVis.band === "2.4GHz" && fiveGHz.length > 0) {
    recommendations.push(
      "You're on 2.4GHz but 5GHz networks are available with good signal. 5GHz offers faster speeds if range is sufficient."
    );
  }

  if (recommendations.length === 0) {
    recommendations.push("WiFi configuration looks good. Connected with decent signal.");
  }

  // Build summary
  const summaryLines = [
    connected ? `WiFi: Connected to "${currentNetwork}"${currentVis ? ` (${currentVis.signal}% signal, ${currentVis.band})` : ""}` : "WiFi: Not connected",
    `Visible networks: ${visible.length} | Saved profiles: ${savedProfiles.length}`,
    "",
    "Visible networks:",
    ...visible.slice(0, 10).map((n) => {
      const icon = n.connected ? "✓" : " ";
      const bars = n.signal > 75 ? "████" : n.signal > 50 ? "███░" : n.signal > 25 ? "██░░" : "█░░░";
      return `  ${icon} ${n.ssid} [${bars} ${n.signal}%] ${n.band} ${n.security}`;
    }),
  ];

  return {
    adapterPresent,
    connected,
    currentNetwork,
    visible,
    savedProfiles,
    summary: summaryLines.join("\n"),
    recommendations,
  };
}
