import { runPowerShell } from "../powershell.js";

interface BitlockerVolume {
  drive: string;
  status: string;
  encryptionPercent: number;
  protectionStatus: string;
  lockStatus: string;
  encryptionMethod: string;
  keyProtectors: string[];
}

interface BitlockerStatusResult {
  volumes: BitlockerVolume[];
  allEncrypted: boolean;
  summary: string;
  recommendations: string[];
}

export async function bitlockerStatus(): Promise<BitlockerStatusResult> {
  const command = `try {
  $volumes = Get-BitLockerVolume -ErrorAction Stop | ForEach-Object {
    [PSCustomObject]@{
      Drive = $_.MountPoint
      Status = $_.VolumeStatus.ToString()
      EncryptionPercent = $_.EncryptionPercentage
      ProtectionStatus = $_.ProtectionStatus.ToString()
      LockStatus = $_.LockStatus.ToString()
      EncryptionMethod = $_.EncryptionMethod.ToString()
      KeyProtectors = @($_.KeyProtector | ForEach-Object { $_.KeyProtectorType.ToString() })
    }
  }
  [PSCustomObject]@{ Available = $true; Volumes = $volumes }
} catch {
  # BitLocker cmdlets not available (Home edition or not admin)
  # Try WMI fallback
  try {
    $wmi = Get-CimInstance -Namespace "root\\CIMV2\\Security\\MicrosoftVolumeEncryption" -ClassName Win32_EncryptableVolume -ErrorAction Stop
    $volumes = $wmi | ForEach-Object {
      $protStatus = switch([int]$_.ProtectionStatus) { 0 { "Off" }; 1 { "On" }; 2 { "Unknown" }; default { "Unknown" } }
      $convStatus = switch([int]$_.ConversionStatus) { 0 { "FullyDecrypted" }; 1 { "FullyEncrypted" }; 2 { "EncryptionInProgress" }; 3 { "DecryptionInProgress" }; default { "Unknown" } }
      [PSCustomObject]@{
        Drive = $_.DriveLetter + ":"
        Status = $convStatus
        EncryptionPercent = if($convStatus -eq "FullyEncrypted") { 100 } else { 0 }
        ProtectionStatus = $protStatus
        LockStatus = "Unlocked"
        EncryptionMethod = ""
        KeyProtectors = @()
      }
    }
    [PSCustomObject]@{ Available = $true; Volumes = $volumes }
  } catch {
    [PSCustomObject]@{ Available = $false; Volumes = @() }
  }
}`;

  const result = await runPowerShell(command, { timeout: 15000 });
  if (!result.success) throw new Error(`Failed to get BitLocker status: ${result.error}`);

  const data = result.data as Record<string, unknown>;

  if (!Boolean(data.Available)) {
    return {
      volumes: [], allEncrypted: false,
      summary: "BitLocker status unavailable. May require Administrator privileges or Windows Pro/Enterprise edition.",
      recommendations: [
        "Could not query BitLocker. Run as Administrator, or this may be Windows Home edition (which uses Device Encryption instead).",
        "Check Settings > Privacy & security > Device encryption for basic encryption status.",
      ],
    };
  }

  const rawVolumes = Array.isArray(data.Volumes) ? data.Volumes : data.Volumes ? [data.Volumes] : [];

  const volumes: BitlockerVolume[] = rawVolumes.map((v: Record<string, unknown>) => ({
    drive: String(v.Drive || ""),
    status: String(v.Status || "Unknown"),
    encryptionPercent: Number(v.EncryptionPercent) || 0,
    protectionStatus: String(v.ProtectionStatus || "Unknown"),
    lockStatus: String(v.LockStatus || "Unknown"),
    encryptionMethod: String(v.EncryptionMethod || ""),
    keyProtectors: Array.isArray(v.KeyProtectors) ? v.KeyProtectors.map(String) : [],
  }));

  const allEncrypted = volumes.length > 0 && volumes.every((v) => v.status === "FullyEncrypted");

  const recommendations: string[] = [];

  const unencrypted = volumes.filter((v) => v.status === "FullyDecrypted");
  if (unencrypted.length > 0) {
    recommendations.push(
      `⚠️ ${unencrypted.length} drive(s) not encrypted: ${unencrypted.map((v) => v.drive).join(", ")}. Enable BitLocker to protect data if the device is lost or stolen.`
    );
  }

  const suspended = volumes.filter((v) => v.protectionStatus === "Off" && v.status === "FullyEncrypted");
  if (suspended.length > 0) {
    recommendations.push(`⚠️ BitLocker protection is suspended on: ${suspended.map((v) => v.drive).join(", ")}. Resume after maintenance.`);
  }

  const noRecoveryKey = volumes.filter((v) => v.keyProtectors.length > 0 && !v.keyProtectors.includes("RecoveryPassword"));
  if (noRecoveryKey.length > 0) {
    recommendations.push("Some volumes don't have a recovery password saved. Back up your recovery key to prevent lockout.");
  }

  if (allEncrypted) {
    recommendations.push("All drives are fully encrypted with BitLocker. Data is protected at rest.");
  }

  if (recommendations.length === 0) {
    recommendations.push("BitLocker configuration reviewed.");
  }

  return {
    volumes,
    allEncrypted,
    summary: [
      `BitLocker: ${allEncrypted ? "All drives encrypted ✓" : "Not all drives encrypted"}`,
      "",
      ...volumes.map((v) => {
        const icon = v.status === "FullyEncrypted" ? "✓" : v.status === "EncryptionInProgress" ? "⏳" : "○";
        return `  ${icon} ${v.drive} — ${v.status} | Protection: ${v.protectionStatus}${v.encryptionMethod ? " | " + v.encryptionMethod : ""}`;
      }),
    ].join("\n"),
    recommendations,
  };
}
