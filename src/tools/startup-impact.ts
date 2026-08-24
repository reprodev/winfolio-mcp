import { runPowerShell } from "../powershell.js";

interface StartupItem {
  name: string;
  command: string;
  impact: string;
  enabled: boolean;
  publisher: string;
}

interface StartupImpactResult {
  items: StartupItem[];
  highImpactCount: number;
  totalEnabled: number;
  summary: string;
  recommendations: string[];
}

export async function startupImpact(): Promise<StartupImpactResult> {
  const command = `# Get startup items with impact from Task Manager's data source
$items = @()

# Registry Run keys (HKLM and HKCU)
$runKeys = @(
  "HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run",
  "HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run"
)

foreach ($key in $runKeys) {
  $entries = Get-ItemProperty $key -ErrorAction SilentlyContinue
  if ($entries) {
    $entries.PSObject.Properties | Where-Object { $_.Name -notin @("PSPath","PSParentPath","PSChildName","PSDrive","PSProvider") } | ForEach-Object {
      $items += [PSCustomObject]@{
        Name = $_.Name
        Command = $_.Value
        Source = "Registry"
        Enabled = $true
      }
    }
  }
}

# Get startup items from CIM (Task Manager source)
$cimStartup = Get-CimInstance -ClassName Win32_StartupCommand -ErrorAction SilentlyContinue
foreach ($s in $cimStartup) {
  $existing = $items | Where-Object { $_.Name -eq $s.Name }
  if (-not $existing) {
    $items += [PSCustomObject]@{
      Name = $s.Name
      Command = $s.Command
      Source = $s.Location
      Enabled = $true
    }
  }
}

# Get startup approved/disabled from Task Manager registry
$disabledKey = "HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run"
$disabled = @()
if (Test-Path $disabledKey) {
  $approvedProps = Get-ItemProperty $disabledKey -ErrorAction SilentlyContinue
  if ($approvedProps) {
    $approvedProps.PSObject.Properties | Where-Object { $_.Name -notin @("PSPath","PSParentPath","PSChildName","PSDrive","PSProvider") } | ForEach-Object {
      $bytes = $_.Value
      if ($bytes -and $bytes.Length -ge 1 -and $bytes[0] -ne 2) {
        $disabled += $_.Name
      }
    }
  }
}

# Mark disabled items
foreach ($item in $items) {
  if ($disabled -contains $item.Name) {
    $item.Enabled = $false
  }
}

# Estimate impact based on common patterns
foreach ($item in $items) {
  $cmd = $item.Command.ToLower()
  $impact = "Low"

  # High impact patterns
  if ($cmd -match "onedrive|teams|discord|slack|spotify|steam|epic|origin") { $impact = "High" }
  elseif ($cmd -match "java|update|helper|agent|tray|service") { $impact = "Medium" }
  elseif ($cmd -match "security|defender|antivirus") { $impact = "Low" }

  $item | Add-Member -NotePropertyName Impact -NotePropertyValue $impact -Force
}

$items | Select-Object Name, Command, Impact, Enabled | Sort-Object @{Expression={$_.Impact -eq 'High'}; Descending=$true}, @{Expression={$_.Enabled}; Descending=$true}`;

  const result = await runPowerShell(command, { timeout: 15000 });
  if (!result.success) throw new Error(`Failed to get startup impact: ${result.error}`);

  const rawItems = Array.isArray(result.data) ? result.data : result.data ? [result.data] : [];

  const items: StartupItem[] = rawItems.map((i: Record<string, unknown>) => ({
    name: String(i.Name || ""),
    command: String(i.Command || ""),
    impact: String(i.Impact || "Low"),
    enabled: Boolean(i.Enabled),
    publisher: "",
  }));

  const highImpactCount = items.filter((i) => i.impact === "High" && i.enabled).length;
  const totalEnabled = items.filter((i) => i.enabled).length;

  const recommendations: string[] = [];

  if (highImpactCount > 3) {
    const highItems = items.filter((i) => i.impact === "High" && i.enabled);
    recommendations.push(
      `${highImpactCount} high-impact startup items: ${highItems.slice(0, 4).map((i) => i.name).join(", ")}. Disable non-essential ones in Task Manager > Startup.`
    );
  }

  if (totalEnabled > 10) {
    recommendations.push(`${totalEnabled} startup items enabled — consider disabling unused ones for faster boot.`);
  }

  if (recommendations.length === 0) {
    recommendations.push("Startup configuration looks reasonable. No excessive high-impact items.");
  }

  return {
    items,
    highImpactCount,
    totalEnabled,
    summary: [
      `Startup Items: ${totalEnabled} enabled (${highImpactCount} high impact) | ${items.length - totalEnabled} disabled`,
      "",
      ...items.slice(0, 15).map((i) => {
        const icon = !i.enabled ? "○" : i.impact === "High" ? "🔴" : i.impact === "Medium" ? "🟡" : "🟢";
        const status = i.enabled ? "" : " [disabled]";
        return `  ${icon} ${i.name} (${i.impact})${status}`;
      }),
      items.length > 15 ? `  ... and ${items.length - 15} more` : "",
    ].filter(Boolean).join("\n"),
    recommendations,
  };
}
