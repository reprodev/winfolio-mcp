import { runPowerShell } from "../powershell.js";

interface WindowsLicenseResult {
  edition: string;
  version: string;
  build: string;
  activationStatus: string;
  isActivated: boolean;
  licenseType: string;
  partialKey: string;
  expirationDate: string | null;
  summary: string;
  recommendations: string[];
}

export async function windowsLicense(): Promise<WindowsLicenseResult> {
  const command = `$os = Get-CimInstance -ClassName Win32_OperatingSystem
$license = Get-CimInstance -ClassName SoftwareLicensingProduct -Filter "ApplicationID='55c92734-d682-4d71-983e-d6ec3f16059f' AND PartialProductKey IS NOT NULL" -ErrorAction SilentlyContinue | Select-Object -First 1

$activationStatus = "Unknown"
$licenseType = "Unknown"
$partialKey = ""
$expiration = $null

if ($license) {
  $activationStatus = switch([int]$license.LicenseStatus) {
    0 { "Unlicensed" }
    1 { "Activated" }
    2 { "Grace Period" }
    3 { "Out-of-Tolerance Grace" }
    4 { "Non-Genuine Grace" }
    5 { "Notification" }
    6 { "Extended Grace" }
    default { "Unknown" }
  }

  $partialKey = $license.PartialProductKey

  # Determine license type
  $desc = $license.Description
  if ($desc -match "VOLUME") { $licenseType = "Volume License" }
  elseif ($desc -match "RETAIL") { $licenseType = "Retail" }
  elseif ($desc -match "OEM") { $licenseType = "OEM (tied to hardware)" }
  elseif ($desc -match "MAK") { $licenseType = "MAK (Multiple Activation Key)" }
  else { $licenseType = "Digital License" }

  if ($license.GracePeriodRemaining -gt 0) {
    $expiration = (Get-Date).AddMinutes($license.GracePeriodRemaining).ToString("yyyy-MM-dd")
  }
}

[PSCustomObject]@{
  Edition = $os.Caption
  Version = (Get-ItemProperty "HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion").DisplayVersion
  Build = $os.BuildNumber + "." + (Get-ItemProperty "HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion").UBR
  ActivationStatus = $activationStatus
  IsActivated = ($activationStatus -eq "Activated")
  LicenseType = $licenseType
  PartialKey = $partialKey
  Expiration = $expiration
}`;

  const result = await runPowerShell(command, { timeout: 15000 });
  if (!result.success) throw new Error(`Failed to get license info: ${result.error}`);

  const data = result.data as Record<string, unknown>;

  const info: WindowsLicenseResult = {
    edition: String(data.Edition || ""),
    version: String(data.Version || ""),
    build: String(data.Build || ""),
    activationStatus: String(data.ActivationStatus || "Unknown"),
    isActivated: Boolean(data.IsActivated),
    licenseType: String(data.LicenseType || "Unknown"),
    partialKey: String(data.PartialKey || ""),
    expirationDate: data.Expiration ? String(data.Expiration) : null,
    summary: "",
    recommendations: [],
  };

  const recommendations: string[] = [];
  if (!info.isActivated) {
    recommendations.push("⚠️ Windows is NOT activated. Some features may be restricted. Activate via Settings > Activation.");
  }
  if (info.expirationDate) {
    recommendations.push(`License grace period expires: ${info.expirationDate}. Activate before then.`);
  }
  if (info.isActivated) {
    recommendations.push(`Windows is properly activated with a ${info.licenseType} license.`);
  }

  info.summary = [
    `${info.edition}`,
    `  Version: ${info.version} (Build ${info.build})`,
    `  Activation: ${info.activationStatus}`,
    `  License: ${info.licenseType}${info.partialKey ? " (key: *****-" + info.partialKey + ")" : ""}`,
  ].join("\n");
  info.recommendations = recommendations;

  return info;
}
