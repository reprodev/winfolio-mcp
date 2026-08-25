import { runPowerShell } from "../powershell.js";

interface RecordingProcess {
  name: string;
  pid: number;
  type: string;
}

interface ScreenRecordingResult {
  detected: boolean;
  processes: RecordingProcess[];
  summary: string;
  recommendations: string[];
}

// Known screen recording / screen sharing processes
const RECORDING_PROCESSES: Record<string, string> = {
  "obs64": "OBS Studio (recording/streaming)",
  "obs32": "OBS Studio (recording/streaming)",
  "streamlabs": "Streamlabs OBS",
  "camtasia": "Camtasia (recording)",
  "snagit": "Snagit (capture)",
  "sharex": "ShareX (capture)",
  "bandicam": "Bandicam (recording)",
  "fraps": "Fraps (recording)",
  "nvidia share": "NVIDIA ShadowPlay",
  "nvcontainer": "NVIDIA Game Overlay",
  "gamebar": "Windows Game Bar",
  "gamebarpresencewriter": "Windows Game Bar",
  "xbox.tcui": "Xbox Game Bar",
  "screenrec": "ScreenRec",
  "loom": "Loom (recording)",
  "zoom": "Zoom (may be screen sharing)",
  "teams": "Microsoft Teams (may be screen sharing)",
  "slack": "Slack (may be screen sharing)",
  "discord": "Discord (may be screen sharing)",
  "anydesk": "AnyDesk (remote access)",
  "teamviewer": "TeamViewer (remote access)",
  "rustdesk": "RustDesk (remote access)",
};

export async function screenRecording(): Promise<ScreenRecordingResult> {
  const processNames = Object.keys(RECORDING_PROCESSES).map((n) => `"${n}"`).join(",");

  const command = `$targets = @(${processNames})
$found = @()

Get-Process -ErrorAction SilentlyContinue | ForEach-Object {
  $lower = $_.Name.ToLower()
  foreach ($target in $targets) {
    if ($lower -like "*$target*" -or $lower -eq $target) {
      $found += [PSCustomObject]@{
        Name = $_.Name
        PID = $_.Id
      }
      break
    }
  }
}

# Also check for active Game Bar recording
$gameBar = Get-Process -Name "GameBar*" -ErrorAction SilentlyContinue
foreach ($gb in $gameBar) {
  $existing = $found | Where-Object { $_.PID -eq $gb.Id }
  if (-not $existing) {
    $found += [PSCustomObject]@{ Name = $gb.Name; PID = $gb.Id }
  }
}

$found | Sort-Object Name -Unique`;

  const result = await runPowerShell(command, { timeout: 10000 });
  if (!result.success) throw new Error(`Failed to check screen recording: ${result.error}`);

  const rawProcs = Array.isArray(result.data) ? result.data : result.data ? [result.data] : [];

  const processes: RecordingProcess[] = rawProcs.map((p: Record<string, unknown>) => {
    const name = String(p.Name || "");
    const lower = name.toLowerCase();
    const type = Object.entries(RECORDING_PROCESSES).find(([key]) => lower.includes(key))?.[1] || "Screen capture software";
    return { name, pid: Number(p.PID) || 0, type };
  });

  const detected = processes.length > 0;

  const recommendations: string[] = [];

  if (detected) {
    const recorders = processes.filter((p) => p.type.includes("recording") || p.type.includes("streaming") || p.type.includes("capture"));
    const sharing = processes.filter((p) => p.type.includes("screen sharing") || p.type.includes("remote"));

    if (recorders.length > 0) {
      recommendations.push(`🎥 Active recording/capture software: ${recorders.map((p) => p.type).join(", ")}`);
    }
    if (sharing.length > 0) {
      recommendations.push(`📺 Screen sharing/remote access active: ${sharing.map((p) => p.type).join(", ")}. Be mindful of sensitive information on screen.`);
    }
  } else {
    recommendations.push("No screen recording or sharing software detected. Screen is private.");
  }

  return {
    detected,
    processes,
    summary: [
      detected ? `⚠️ Screen Recording/Sharing: ${processes.length} active process(es)` : "✓ No screen recording/sharing detected",
      "",
      ...processes.map((p) => `  - ${p.name} (PID ${p.pid}): ${p.type}`),
    ].join("\n"),
    recommendations,
  };
}
