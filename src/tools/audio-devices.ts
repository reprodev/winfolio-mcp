import { runPowerShell } from "../powershell.js";

interface AudioDevice {
  name: string;
  type: "playback" | "recording";
  status: string;
  isDefault: boolean;
  volume: number | null;
  muted: boolean | null;
}

interface AudioDevicesResult {
  devices: AudioDevice[];
  defaultPlayback: string | null;
  defaultRecording: string | null;
  summary: string;
  recommendations: string[];
}

export async function audioDevices(): Promise<AudioDevicesResult> {
  // Get audio devices using Windows Audio cmdlets
  const command = `# Get playback devices
$playback = Get-CimInstance -Namespace "root\\cimv2" -ClassName Win32_SoundDevice -ErrorAction SilentlyContinue | ForEach-Object {
  [PSCustomObject]@{
    Name = $_.Name
    Type = "playback"
    Status = $_.Status
    Manufacturer = $_.Manufacturer
  }
}

# Get default audio endpoint info via registry
$defaultPlayback = $null
$defaultRecording = $null
try {
  Add-Type -AssemblyName System.Windows.Forms -ErrorAction SilentlyContinue
  $defaultPlayback = (Get-ItemProperty "HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced" -ErrorAction SilentlyContinue).DefaultPlaybackDevice
} catch {}

# Get volume level
$volume = $null
$muted = $null
try {
  Add-Type -TypeDefinition @'
using System.Runtime.InteropServices;
[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioEndpointVolume {
    int dummy1(); int dummy2(); int dummy3(); int dummy4(); int dummy5(); int dummy6(); int dummy7(); int dummy8(); int dummy9(); int dummy10(); int dummy11(); int dummy12();
    int GetMasterVolumeLevelScalar(out float level);
    int dummy13();
    int GetMute(out bool mute);
}
'@ -ErrorAction SilentlyContinue
} catch {}

# Fallback: get volume from PowerShell Audio module or NirCmd output
$audioInfo = @{
  Devices = if($playback) { $playback } else { @() }
  Volume = $volume
  Muted = $muted
}
$audioInfo`;

  // Simpler approach: just use WMI and registry
  const simpleCommand = `$devices = @()

# Sound devices from WMI
Get-CimInstance -ClassName Win32_SoundDevice -ErrorAction SilentlyContinue | ForEach-Object {
  $devices += [PSCustomObject]@{
    Name = $_.Name
    Type = "playback"
    Status = if($_.Status -eq 'OK') { 'Active' } else { $_.Status }
    IsDefault = $false
  }
}

# Check for recording devices via PnP
Get-PnpDevice -Class AudioEndpoint -ErrorAction SilentlyContinue | Where-Object { $_.Status -eq 'OK' } | ForEach-Object {
  $isPlayback = $_.FriendlyName -match "(?i)(speaker|headphone|output|realtek|audio.*out)"
  $devices += [PSCustomObject]@{
    Name = $_.FriendlyName
    Type = if($isPlayback) { "playback" } else { "recording" }
    Status = "Active"
    IsDefault = $false
  }
}

# Deduplicate by name
$devices | Sort-Object Name -Unique | Select-Object -First 20`;

  const result = await runPowerShell(simpleCommand, { timeout: 10000 });

  if (!result.success) {
    throw new Error(`Failed to get audio devices: ${result.error}`);
  }

  const rawDevices = Array.isArray(result.data) ? result.data : result.data ? [result.data] : [];

  const devices: AudioDevice[] = rawDevices.map((d: Record<string, unknown>) => ({
    name: String(d.Name || "Unknown"),
    type: String(d.Type || "playback") as "playback" | "recording",
    status: String(d.Status || "Unknown"),
    isDefault: Boolean(d.IsDefault),
    volume: null,
    muted: null,
  }));

  const playbackDevices = devices.filter((d) => d.type === "playback");
  const recordingDevices = devices.filter((d) => d.type === "recording");

  // Build recommendations
  const recommendations: string[] = [];

  if (devices.length === 0) {
    recommendations.push("⚠️ No audio devices detected. Check Device Manager for disabled or missing audio drivers.");
  }

  const inactive = devices.filter((d) => d.status !== "Active" && d.status !== "OK");
  if (inactive.length > 0) {
    recommendations.push(
      `${inactive.length} device(s) not active: ${inactive.map((d) => d.name).join(", ")}`
    );
  }

  if (playbackDevices.length === 0) {
    recommendations.push("No playback devices found. Audio output may not work.");
  }

  if (recordingDevices.length === 0) {
    recommendations.push("No recording devices detected. Microphone input may not be available.");
  }

  if (recommendations.length === 0) {
    recommendations.push("Audio configuration looks good. Devices are active.");
  }

  return {
    devices,
    defaultPlayback: playbackDevices.length > 0 ? playbackDevices[0].name : null,
    defaultRecording: recordingDevices.length > 0 ? recordingDevices[0].name : null,
    summary: [
      `Audio Devices: ${devices.length} total (${playbackDevices.length} playback, ${recordingDevices.length} recording)`,
      "",
      ...devices.map((d) => `  - ${d.name} [${d.type}] — ${d.status}`),
    ].join("\n"),
    recommendations,
  };
}
