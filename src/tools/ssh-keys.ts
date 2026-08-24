import { runPowerShell } from "../powershell.js";

interface SshKey {
  file: string;
  type: string;
  bits: number | null;
  fingerprint: string;
  comment: string;
  hasPassphrase: string;
  ageDays: number;
}

interface SshKeysResult {
  keys: SshKey[];
  configExists: boolean;
  agentRunning: boolean;
  summary: string;
  recommendations: string[];
}

export async function sshKeys(): Promise<SshKeysResult> {
  const command = `$sshDir = "$env:USERPROFILE\\.ssh"
$keys = @()
$configExists = Test-Path "$sshDir\\config"

if (Test-Path $sshDir) {
  # Find private key files (no extension or common key extensions)
  Get-ChildItem -Path $sshDir -File -ErrorAction SilentlyContinue | Where-Object {
    $_.Extension -eq "" -or $_.Name -match "^id_" -and $_.Extension -ne ".pub"
  } | Where-Object { $_.Name -ne "config" -and $_.Name -ne "known_hosts" -and $_.Name -ne "authorized_keys" } | ForEach-Object {
    $keyFile = $_.FullName
    $pubFile = "$keyFile.pub"
    $type = "unknown"
    $bits = $null
    $fingerprint = ""
    $comment = ""

    # Try to read public key for metadata
    if (Test-Path $pubFile) {
      $pubContent = Get-Content $pubFile -ErrorAction SilentlyContinue
      if ($pubContent -match "^(ssh-rsa|ssh-ed25519|ecdsa-sha2-\\S+)\\s+\\S+\\s*(.*)") {
        $type = $Matches[1]
        $comment = $Matches[2].Trim()
      }

      # Get fingerprint via ssh-keygen
      $fp = ssh-keygen -lf $pubFile 2>$null
      if ($fp -match "(\\d+)\\s+(\\S+)") {
        $bits = [int]$Matches[1]
        $fingerprint = $Matches[2]
      }
    } else {
      # Try reading the private key header
      $firstLine = Get-Content $keyFile -TotalCount 1 -ErrorAction SilentlyContinue
      if ($firstLine -match "RSA") { $type = "ssh-rsa" }
      elseif ($firstLine -match "ED25519") { $type = "ssh-ed25519" }
      elseif ($firstLine -match "EC") { $type = "ecdsa" }
      elseif ($firstLine -match "OPENSSH") { $type = "openssh-format" }
    }

    $ageDays = [math]::Floor(((Get-Date) - $_.LastWriteTime).TotalDays)

    # Check if key has passphrase (heuristic: encrypted keys have ENCRYPTED in header)
    $hasPass = "Unknown"
    $header = Get-Content $keyFile -TotalCount 3 -ErrorAction SilentlyContinue
    if ($header -match "ENCRYPTED") { $hasPass = "Yes" }
    elseif ($header -match "OPENSSH PRIVATE KEY") { $hasPass = "Unknown (new format)" }
    elseif ($header -match "BEGIN.*PRIVATE KEY") { $hasPass = "No" }

    $keys += [PSCustomObject]@{
      File = $_.Name
      Type = $type
      Bits = $bits
      Fingerprint = $fingerprint
      Comment = $comment
      HasPassphrase = $hasPass
      AgeDays = $ageDays
    }
  }
}

# Check if ssh-agent is running
$agentRunning = $false
$agent = Get-Service ssh-agent -ErrorAction SilentlyContinue
if ($agent -and $agent.Status -eq 'Running') { $agentRunning = $true }

[PSCustomObject]@{
  Keys = $keys
  ConfigExists = $configExists
  AgentRunning = $agentRunning
}`;

  const result = await runPowerShell(command, { timeout: 10000 });
  if (!result.success) throw new Error(`Failed to check SSH keys: ${result.error}`);

  const data = result.data as Record<string, unknown>;
  const rawKeys = Array.isArray(data.Keys) ? data.Keys : data.Keys ? [data.Keys] : [];

  const keys: SshKey[] = rawKeys.map((k: Record<string, unknown>) => ({
    file: String(k.File || ""),
    type: String(k.Type || "unknown"),
    bits: k.Bits != null ? Number(k.Bits) : null,
    fingerprint: String(k.Fingerprint || ""),
    comment: String(k.Comment || ""),
    hasPassphrase: String(k.HasPassphrase || "Unknown"),
    ageDays: Number(k.AgeDays) || 0,
  }));

  const configExists = Boolean(data.ConfigExists);
  const agentRunning = Boolean(data.AgentRunning);

  const recommendations: string[] = [];

  if (keys.length === 0) {
    recommendations.push("No SSH keys found in ~/.ssh. Generate one with: ssh-keygen -t ed25519 -C \"your@email.com\"");
  }

  const noPassphrase = keys.filter((k) => k.hasPassphrase === "No");
  if (noPassphrase.length > 0) {
    recommendations.push(`⚠️ ${noPassphrase.length} key(s) have no passphrase: ${noPassphrase.map((k) => k.file).join(", ")}. Add one with: ssh-keygen -p -f ~/.ssh/${noPassphrase[0].file}`);
  }

  const oldKeys = keys.filter((k) => k.ageDays > 365 * 2);
  if (oldKeys.length > 0) {
    recommendations.push(`${oldKeys.length} key(s) are over 2 years old. Consider rotating for security.`);
  }

  const rsaKeys = keys.filter((k) => k.type === "ssh-rsa" && (k.bits || 0) < 4096);
  if (rsaKeys.length > 0) {
    recommendations.push("RSA keys with <4096 bits detected. Prefer ed25519 for better security and performance.");
  }

  if (!agentRunning) {
    recommendations.push("SSH agent is not running. Start it: Set-Service ssh-agent -StartupType Automatic; Start-Service ssh-agent");
  }

  if (!configExists && keys.length > 0) {
    recommendations.push("No ~/.ssh/config file. Create one to define host aliases and per-host key selection.");
  }

  if (recommendations.length === 0) {
    recommendations.push("SSH key configuration looks good.");
  }

  return {
    keys,
    configExists,
    agentRunning,
    summary: [
      `SSH Keys: ${keys.length} found | Agent: ${agentRunning ? "Running" : "Stopped"} | Config: ${configExists ? "Present" : "Missing"}`,
      "",
      ...keys.map((k) => `  - ${k.file} [${k.type}${k.bits ? "/" + k.bits : ""}] — ${k.comment || "no comment"} (${k.ageDays}d old, passphrase: ${k.hasPassphrase})`),
    ].join("\n"),
    recommendations,
  };
}
