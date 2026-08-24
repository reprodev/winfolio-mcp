import { runPowerShell } from "../powershell.js";

interface BiosDetails {
  manufacturer: string;
  version: string;
  releaseDate: string;
  ageDays: number;
  serialNumber: string;
  secureBoot: boolean;
  uefiMode: boolean;
  tpmVersion: string;
  tpmReady: boolean;
}

interface BiosInfoResult {
  bios: BiosDetails;
  summary: string;
  recommendations: string[];
}

export async function biosInfo(): Promise<BiosInfoResult> {
  const command = `$bios = Get-CimInstance -ClassName Win32_BIOS
$cs = Get-CimInstance -ClassName Win32_ComputerSystem

# Check Secure Boot
$secureBoot = $false
try {
  $sb = Confirm-SecureBootUEFI -ErrorAction Stop
  $secureBoot = $sb
} catch {}

# Check UEFI vs Legacy
$uefi = $false
try {
  $fwType = (Get-ItemProperty "HKLM:\\SYSTEM\\CurrentControlSet\\Control\\SecureBoot\\State" -ErrorAction SilentlyContinue).UEFISecureBootEnabled
  $uefi = $true  # If the key exists, we're in UEFI mode
} catch {}
# Fallback check
if (-not $uefi) {
  try {
    $env:firmware_type = $null
    $fwEnv = [System.Environment]::GetEnvironmentVariable("firmware_type", "Machine")
    if ($fwEnv -eq "UEFI") { $uefi = $true }
  } catch {}
}
# Another fallback
if (-not $uefi) {
  $bcdedit = bcdedit /enum "{current}" 2>$null | Select-String "path.*efi"
  if ($bcdedit) { $uefi = $true }
}

# Check TPM
$tpmVersion = ""
$tpmReady = $false
try {
  $tpm = Get-Tpm -ErrorAction Stop
  $tpmReady = $tpm.TpmReady
  $tpmInfo = Get-CimInstance -Namespace "root\\cimv2\\Security\\MicrosoftTpm" -ClassName Win32_Tpm -ErrorAction Stop
  $tpmVersion = $tpmInfo.SpecVersion.Split(",")[0].Trim()
} catch {}

$releaseDate = ""
$ageDays = 0
if ($bios.ReleaseDate) {
  $releaseDate = $bios.ReleaseDate.ToString("yyyy-MM-dd")
  $ageDays = [math]::Floor(((Get-Date) - $bios.ReleaseDate).TotalDays)
}

[PSCustomObject]@{
  Manufacturer = if($cs.Manufacturer) { $cs.Manufacturer } else { $bios.Manufacturer }
  Version = $bios.SMBIOSBIOSVersion
  ReleaseDate = $releaseDate
  AgeDays = $ageDays
  SerialNumber = $bios.SerialNumber
  SecureBoot = $secureBoot
  UEFIMode = $uefi
  TPMVersion = $tpmVersion
  TPMReady = $tpmReady
}`;

  const result = await runPowerShell(command, { timeout: 15000 });

  if (!result.success) {
    throw new Error(`Failed to get BIOS info: ${result.error}`);
  }

  const data = result.data as Record<string, unknown>;

  const bios: BiosDetails = {
    manufacturer: String(data.Manufacturer || "Unknown"),
    version: String(data.Version || "Unknown"),
    releaseDate: String(data.ReleaseDate || "Unknown"),
    ageDays: Number(data.AgeDays) || 0,
    serialNumber: String(data.SerialNumber || ""),
    secureBoot: Boolean(data.SecureBoot),
    uefiMode: Boolean(data.UEFIMode),
    tpmVersion: String(data.TPMVersion || "Not detected"),
    tpmReady: Boolean(data.TPMReady),
  };

  // Build recommendations
  const recommendations: string[] = [];

  if (bios.ageDays > 365 * 3) {
    const years = Math.floor(bios.ageDays / 365);
    recommendations.push(
      `BIOS/UEFI firmware is ${years} years old. Check manufacturer's site for updates that fix security vulnerabilities or improve stability.`
    );
  }

  if (!bios.secureBoot) {
    recommendations.push(
      "⚠️ Secure Boot is disabled. Enable it in BIOS settings for better protection against boot-level malware (required for Windows 11)."
    );
  }

  if (!bios.uefiMode) {
    recommendations.push(
      "System is running in Legacy BIOS mode (not UEFI). Modern systems should use UEFI for security features like Secure Boot."
    );
  }

  if (!bios.tpmReady) {
    if (bios.tpmVersion) {
      recommendations.push(`TPM ${bios.tpmVersion} detected but not ready. Enable in BIOS for BitLocker and Windows 11 compatibility.`);
    } else {
      recommendations.push("TPM not detected. Required for BitLocker and Windows 11. Check BIOS settings (may be labeled fTPM or PTT).");
    }
  } else if (bios.tpmVersion && parseFloat(bios.tpmVersion) < 2) {
    recommendations.push(`TPM version ${bios.tpmVersion} — Windows 11 requires TPM 2.0. Check for firmware updates.`);
  }

  if (recommendations.length === 0) {
    recommendations.push("BIOS/UEFI configuration is modern and secure. Secure Boot and TPM are properly configured.");
  }

  // Build summary
  const summaryLines = [
    `BIOS/UEFI: ${bios.manufacturer}`,
    `  Version: ${bios.version} (${bios.releaseDate})`,
    `  Mode: ${bios.uefiMode ? "UEFI" : "Legacy BIOS"}`,
    `  Secure Boot: ${bios.secureBoot ? "✓ Enabled" : "○ Disabled"}`,
    `  TPM: ${bios.tpmVersion || "Not detected"} — ${bios.tpmReady ? "Ready" : "Not ready"}`,
  ];

  return {
    bios,
    summary: summaryLines.join("\n"),
    recommendations,
  };
}
