import { runPowerShell } from "../powershell.js";

interface BluetoothDevice {
  name: string;
  connected: boolean;
  category: string;
  batteryLevel: number | null;
  lastSeen: string;
}

interface BluetoothDevicesResult {
  available: boolean;
  devices: BluetoothDevice[];
  connectedCount: number;
  summary: string;
  recommendations: string[];
}

export async function bluetoothDevices(): Promise<BluetoothDevicesResult> {
  // Check if Bluetooth adapter exists and get paired devices
  const command = `$btAdapter = Get-PnpDevice -Class Bluetooth -ErrorAction SilentlyContinue | Where-Object { $_.FriendlyName -like "*Bluetooth*" -and $_.InstanceId -notlike "*BTHENUM*" }
if (-not $btAdapter) {
  [PSCustomObject]@{ Available = $false; Devices = @() }
} else {
  $devices = Get-PnpDevice -Class Bluetooth -ErrorAction SilentlyContinue | Where-Object { $_.InstanceId -like "BTHENUM*" }
  $results = @()
  foreach ($dev in $devices) {
    $battery = $null
    try {
      $batteryInfo = Get-PnpDeviceProperty -InstanceId $dev.InstanceId -KeyName '{104EA319-6EE2-4701-BD47-8DDBF425BBE5} 2' -ErrorAction SilentlyContinue
      if ($batteryInfo.Data) { $battery = [int]$batteryInfo.Data }
    } catch {}

    $category = "Other"
    $name = $dev.FriendlyName
    if ($name -match "(?i)(headphone|earphone|earbud|airpod|buds|speaker|audio|sound)") { $category = "Audio" }
    elseif ($name -match "(?i)(mouse|mice)") { $category = "Mouse" }
    elseif ($name -match "(?i)(keyboard|keys)") { $category = "Keyboard" }
    elseif ($name -match "(?i)(phone|iphone|galaxy|pixel)") { $category = "Phone" }
    elseif ($name -match "(?i)(controller|gamepad|xbox|dualsense)") { $category = "Controller" }

    $results += [PSCustomObject]@{
      Name = $dev.FriendlyName
      Connected = ($dev.Status -eq 'OK')
      Category = $category
      BatteryLevel = $battery
      Status = $dev.Status
    }
  }
  [PSCustomObject]@{ Available = $true; Devices = $results }
}`;

  const result = await runPowerShell(command, { timeout: 15000 });

  if (!result.success) {
    throw new Error(`Failed to get Bluetooth devices: ${result.error}`);
  }

  const data = result.data as Record<string, unknown>;

  if (!data.Available) {
    return {
      available: false,
      devices: [],
      connectedCount: 0,
      summary: "No Bluetooth adapter detected on this system.",
      recommendations: [
        "No Bluetooth adapter found. This may be a desktop without Bluetooth or the adapter is disabled.",
        "Check Device Manager > Bluetooth to verify adapter status.",
      ],
    };
  }

  const rawDevices = Array.isArray(data.Devices) ? data.Devices : data.Devices ? [data.Devices] : [];

  const devices: BluetoothDevice[] = rawDevices.map((d: Record<string, unknown>) => ({
    name: String(d.Name || "Unknown"),
    connected: Boolean(d.Connected),
    category: String(d.Category || "Other"),
    batteryLevel: d.BatteryLevel != null ? Number(d.BatteryLevel) : null,
    lastSeen: String(d.Status || "Unknown"),
  }));

  const connectedCount = devices.filter((d) => d.connected).length;

  // Build recommendations
  const recommendations: string[] = [];

  const lowBattery = devices.filter((d) => d.batteryLevel !== null && d.batteryLevel < 20);
  if (lowBattery.length > 0) {
    for (const dev of lowBattery) {
      recommendations.push(`⚠️ ${dev.name} battery is low (${dev.batteryLevel}%) — charge soon.`);
    }
  }

  const disconnected = devices.filter((d) => !d.connected);
  if (disconnected.length > 5) {
    recommendations.push(
      `${disconnected.length} paired devices are not connected. Remove unused pairings to keep the list clean.`
    );
  }

  if (recommendations.length === 0) {
    recommendations.push("Bluetooth devices look good. No issues detected.");
  }

  // Build summary
  const summaryLines = [
    `Bluetooth: Active | ${devices.length} paired device(s), ${connectedCount} connected`,
    "",
    ...devices.map((d) => {
      const status = d.connected ? "✓ Connected" : "○ Paired";
      const battery = d.batteryLevel !== null ? ` | Battery: ${d.batteryLevel}%` : "";
      return `  - ${d.name} [${d.category}] — ${status}${battery}`;
    }),
  ];

  return {
    available: true,
    devices,
    connectedCount,
    summary: summaryLines.join("\n"),
    recommendations,
  };
}
