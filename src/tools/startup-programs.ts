import { runPowerShell } from "../powershell.js";

interface StartupItem {
  name: string;
  command: string;
  location: string;
  enabled: boolean;
  publisher: string;
}

interface StartupProgramsResult {
  items: StartupItem[];
  summary: string;
  recommendations: string[];
}

// Known bloatware / safe to disable startup items
const BLOATWARE: Record<string, string> = {
  "itunes helper": "iTunes Helper — only needed if you sync Apple devices frequently",
  "spotify": "Spotify — opens on login, safe to disable and launch manually",
  "discord": "Discord — safe to disable, launch manually when needed",
  "steam": "Steam Client — safe to disable unless you want auto-updates on boot",
  "epicgameslauncher": "Epic Games Launcher — safe to disable, launch manually",
  "gog galaxy": "GOG Galaxy — safe to disable, launch manually",
  "origin": "EA Origin — safe to disable, launch manually",
  "microsoft teams": "Microsoft Teams — known to slow boot significantly, safe to disable for personal use",
  "teams": "Microsoft Teams — known to slow boot significantly",
  "skype": "Skype — safe to disable unless you use it for calls regularly",
  "onedrive": "OneDrive — safe to disable if you don't use cloud sync (files won't sync until re-enabled)",
  "cortana": "Cortana — safe to disable if you don't use voice assistant",
  "adobe creative cloud": "Adobe Creative Cloud — safe to disable, apps still work when launched manually",
  "adobe updater": "Adobe Updater — safe to disable, check for updates manually",
  "ccleaner": "CCleaner monitoring — the monitoring agent is unnecessary, CCleaner works fine launched manually",
  "utorrent": "uTorrent — safe to disable, launch manually when needed",
  "bittorrent": "BitTorrent — safe to disable, launch manually when needed",
  "zoom": "Zoom — safe to disable, launch manually for meetings",
  "razer synapse": "Razer Synapse — safe to disable if you don't need custom macros/lighting on boot",
  "logitech g hub": "Logitech G HUB — safe to disable if you don't need custom profiles on boot",
  "corsair icue": "Corsair iCUE — safe to disable if you don't need custom RGB/macros on boot",
};

// Items that should generally stay enabled
const KEEP_ENABLED: Record<string, string> = {
  "windows security": "Windows Security / Defender — keep enabled for protection",
  "securityhealth": "Windows Security Health — keep enabled",
  "realtek": "Realtek Audio — needed for sound to work properly",
  "nvidia": "NVIDIA driver/GeForce Experience — needed for GPU management",
  "amd": "AMD driver — needed for GPU/CPU management",
  "intel": "Intel driver — needed for hardware management",
  "avg": "AVG Antivirus — keep enabled for protection",
  "avast": "Avast Antivirus — keep enabled for protection",
  "norton": "Norton Security — keep enabled for protection",
  "malwarebytes": "Malwarebytes — keep enabled for protection",
};

export async function startupPrograms(): Promise<StartupProgramsResult> {
  // Query startup items from CIM (Win32_StartupCommand) and registry
  const command = `$items = @()
$regPaths = @('HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', 'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run')
foreach ($path in $regPaths) {
  if (Test-Path $path) {
    $entries = Get-ItemProperty -Path $path -ErrorAction SilentlyContinue
    $entries.PSObject.Properties | Where-Object { $_.Name -notin @('PSPath','PSParentPath','PSChildName','PSProvider','PSDrive') } | ForEach-Object {
      $items += [PSCustomObject]@{ Name = $_.Name; Command = $_.Value; Location = $path; Enabled = $true; Publisher = '' }
    }
  }
}
$taskItems = Get-ScheduledTask -ErrorAction SilentlyContinue | Where-Object { $_.Settings.DisallowStartIfOnBatteries -eq $false -or $_.Triggers.CimClass.CimClassName -contains 'MSFT_TaskLogonTrigger' } | Where-Object { $_.Principal.UserId -like '*Users*' -or $_.Principal.UserId -like '*$env:USERNAME*' -or $_.TaskPath -like '*\\Microsoft\\Windows\\*' -eq $false } | Select-Object -First 20 -Property TaskName, State, TaskPath
foreach ($task in $taskItems) {
  if ($task.TaskPath -notlike '*\\Microsoft\\Windows\\*') {
    $items += [PSCustomObject]@{ Name = $task.TaskName; Command = '(Scheduled Task)'; Location = 'Task Scheduler: ' + $task.TaskPath; Enabled = ($task.State -eq 'Ready'); Publisher = '' }
  }
}
$items | Select-Object -First 40`;

  const result = await runPowerShell(command, { timeout: 20000 });

  if (!result.success) {
    throw new Error(`Failed to get startup programs: ${result.error}`);
  }

  let items: StartupItem[] = [];
  if (result.data) {
    const raw = Array.isArray(result.data) ? result.data : [result.data];
    items = raw.map((item: Record<string, unknown>) => ({
      name: String(item.Name || "Unknown"),
      command: String(item.Command || ""),
      location: String(item.Location || "Unknown"),
      enabled: item.Enabled !== false,
      publisher: String(item.Publisher || ""),
    }));
  }

  // Build recommendations
  const recommendations: string[] = [];
  const disableCandidates: string[] = [];

  for (const item of items) {
    if (!item.enabled) continue;

    const nameLower = item.name.toLowerCase();
    const commandLower = item.command.toLowerCase();

    // Check against bloatware list
    for (const [key, desc] of Object.entries(BLOATWARE)) {
      if (nameLower.includes(key) || commandLower.includes(key)) {
        disableCandidates.push(`${item.name} — ${desc}`);
        break;
      }
    }
  }

  if (disableCandidates.length > 0) {
    recommendations.push(
      `Found ${disableCandidates.length} startup items you could safely disable to speed up boot:`
    );
    for (const candidate of disableCandidates) {
      recommendations.push(`  - ${candidate}`);
    }
    recommendations.push(
      "To disable: Open Task Manager (Ctrl+Shift+Esc) > Startup tab > right-click the item > Disable"
    );
  }

  const enabledCount = items.filter((i) => i.enabled).length;
  if (enabledCount > 15) {
    recommendations.push(
      `You have ${enabledCount} startup programs enabled. This is quite high and likely slows your boot time. Consider disabling non-essential items.`
    );
  }

  if (recommendations.length === 0) {
    recommendations.push("Startup configuration looks reasonable. No obvious bloatware detected.");
  }

  // Build summary
  const enabledItems = items.filter((i) => i.enabled);
  const disabledItems = items.filter((i) => !i.enabled);

  const summaryLines = [
    `Startup Programs: ${enabledItems.length} enabled, ${disabledItems.length} disabled`,
    "",
    "Enabled startup items:",
  ];

  for (const item of enabledItems) {
    const nameLower = item.name.toLowerCase();
    const commandLower = item.command.toLowerCase();
    let tag = "";

    // Tag items
    for (const key of Object.keys(BLOATWARE)) {
      if (nameLower.includes(key) || commandLower.includes(key)) {
        tag = " [SAFE TO DISABLE]";
        break;
      }
    }
    for (const key of Object.keys(KEEP_ENABLED)) {
      if (nameLower.includes(key) || commandLower.includes(key)) {
        tag = " [KEEP]";
        break;
      }
    }

    const loc = item.location.includes("HKCU") ? "User" : item.location.includes("HKLM") ? "System" : "Task";
    summaryLines.push(`  [${loc}] ${item.name}${tag}`);
    summaryLines.push(`         ${item.command.substring(0, 100)}${item.command.length > 100 ? "..." : ""}`);
  }

  return {
    items,
    summary: summaryLines.join("\n"),
    recommendations,
  };
}
