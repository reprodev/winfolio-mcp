import { runPowerShell } from "../powershell.js";

interface DisableStartupItemResult {
  success: boolean;
  itemName: string;
  action: "disabled" | "enabled";
  summary: string;
  recommendations: string[];
}

export async function disableStartupItem(params: {
  name: string;
  enable?: boolean;
}): Promise<DisableStartupItemResult> {
  const { name, enable = false } = params;

  if (!name || name.trim().length === 0) {
    throw new Error("Startup item name is required.");
  }

  const action = enable ? "enabled" : "disabled";

  // The startup approved registry stores enabled/disabled state
  // Byte array: first byte 02 = enabled, 03 = disabled
  const command = `$name = "${name.replace(/"/g, '""')}"
$found = $false

# Check HKCU Run key
$runKey = "HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run"
$approvedKey = "HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run"

$runProps = Get-ItemProperty $runKey -ErrorAction SilentlyContinue
if ($runProps.PSObject.Properties.Name -contains $name) {
  $found = $true

  # Set the approved state
  if (Test-Path $approvedKey) {
    ${enable ? `
    # Enable: set first byte to 02 (enabled)
    $bytes = [byte[]](2,0,0,0,0,0,0,0,0,0,0,0)
    Set-ItemProperty -Path $approvedKey -Name $name -Value $bytes -Force
    ` : `
    # Disable: set first byte to 03 (disabled)
    $bytes = [byte[]](3,0,0,0,0,0,0,0,0,0,0,0)
    Set-ItemProperty -Path $approvedKey -Name $name -Value $bytes -Force
    `}
  }
  Write-Output "done"
}

# Also check HKLM Run key
if (-not $found) {
  $runKeyLM = "HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run"
  $approvedKeyLM = "HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run"
  $runPropsLM = Get-ItemProperty $runKeyLM -ErrorAction SilentlyContinue
  if ($runPropsLM.PSObject.Properties.Name -contains $name) {
    $found = $true
    if (Test-Path $approvedKeyLM) {
      ${enable ? `
      $bytes = [byte[]](2,0,0,0,0,0,0,0,0,0,0,0)
      Set-ItemProperty -Path $approvedKeyLM -Name $name -Value $bytes -Force
      ` : `
      $bytes = [byte[]](3,0,0,0,0,0,0,0,0,0,0,0)
      Set-ItemProperty -Path $approvedKeyLM -Name $name -Value $bytes -Force
      `}
    }
    Write-Output "done"
  }
}

if (-not $found) {
  Write-Error "Startup item '$name' not found in Run registry keys."
  exit 1
}`;

  const result = await runPowerShell(command, { parseJson: false });

  if (!result.success) {
    throw new Error(`Failed to ${enable ? "enable" : "disable"} startup item '${name}': ${result.error}. Use startup_impact to list available items.`);
  }

  return {
    success: true,
    itemName: name,
    action,
    summary: `✓ Startup item '${name}' ${action}. Change takes effect on next login.`,
    recommendations: [
      `'${name}' has been ${action}. This takes effect on next login/reboot.`,
      enable ? "The program will run at startup again." : "The program will no longer run at startup. Re-enable with enable=true if needed.",
    ],
  };
}
