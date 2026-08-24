import { runPowerShell } from "../powershell.js";

interface PrivacySetting {
  category: string;
  setting: string;
  value: string;
  concern: "low" | "medium" | "high";
}

interface PrivacySettingsResult {
  settings: PrivacySetting[];
  highConcernCount: number;
  summary: string;
  recommendations: string[];
}

export async function privacySettings(): Promise<PrivacySettingsResult> {
  const command = `$settings = @()

# Telemetry level
$telemetry = (Get-ItemProperty "HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\DataCollection" -ErrorAction SilentlyContinue).AllowTelemetry
$telLevel = switch([int]$telemetry) { 0 { "Security (minimal)" }; 1 { "Basic" }; 2 { "Enhanced" }; 3 { "Full" }; default { "Default (Full)" } }
$settings += [PSCustomObject]@{ Category = "Telemetry"; Setting = "Diagnostic data level"; Value = $telLevel; Concern = if([int]$telemetry -ge 3 -or $null -eq $telemetry) { "high" } else { "low" } }

# Advertising ID
$adId = (Get-ItemProperty "HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\AdvertisingInfo" -ErrorAction SilentlyContinue).Enabled
$settings += [PSCustomObject]@{ Category = "Advertising"; Setting = "Advertising ID"; Value = if($adId -eq 0) { "Disabled" } else { "Enabled" }; Concern = if($adId -ne 0) { "medium" } else { "low" } }

# Location
$location = (Get-ItemProperty "HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\location" -ErrorAction SilentlyContinue).Value
$settings += [PSCustomObject]@{ Category = "Location"; Setting = "Location services"; Value = if($location -eq "Deny") { "Disabled" } else { "Enabled" }; Concern = if($location -ne "Deny") { "medium" } else { "low" } }

# Camera access
$camera = (Get-ItemProperty "HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\webcam" -ErrorAction SilentlyContinue).Value
$settings += [PSCustomObject]@{ Category = "Camera"; Setting = "Camera access"; Value = if($camera -eq "Deny") { "Blocked" } else { "Allowed" }; Concern = "low" }

# Microphone access
$mic = (Get-ItemProperty "HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\microphone" -ErrorAction SilentlyContinue).Value
$settings += [PSCustomObject]@{ Category = "Microphone"; Setting = "Microphone access"; Value = if($mic -eq "Deny") { "Blocked" } else { "Allowed" }; Concern = "low" }

# Activity History
$activityHistory = (Get-ItemProperty "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\System" -ErrorAction SilentlyContinue).EnableActivityFeed
$settings += [PSCustomObject]@{ Category = "Activity"; Setting = "Activity history"; Value = if($activityHistory -eq 0) { "Disabled" } else { "Enabled" }; Concern = if($activityHistory -ne 0) { "medium" } else { "low" } }

# Cortana / search highlights
$cortana = (Get-ItemProperty "HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Search" -ErrorAction SilentlyContinue).CortanaConsent
$settings += [PSCustomObject]@{ Category = "Search"; Setting = "Cortana/Search highlights"; Value = if($cortana -eq 0) { "Disabled" } else { "Enabled" }; Concern = "low" }

# Cloud clipboard sync
$cloudClip = (Get-ItemProperty "HKCU:\\SOFTWARE\\Microsoft\\Clipboard" -ErrorAction SilentlyContinue).EnableCloudClipboard
$settings += [PSCustomObject]@{ Category = "Clipboard"; Setting = "Cloud clipboard sync"; Value = if($cloudClip -eq 1) { "Enabled" } else { "Disabled" }; Concern = if($cloudClip -eq 1) { "medium" } else { "low" } }

# Wi-Fi Sense (sharing)
$wifiSense = (Get-ItemProperty "HKLM:\\SOFTWARE\\Microsoft\\WcmSvc\\wifinetworkmanager\\config" -ErrorAction SilentlyContinue).AutoConnectAllowedOEM
$settings += [PSCustomObject]@{ Category = "Network"; Setting = "Wi-Fi auto-connect to suggested"; Value = if($wifiSense -eq 0) { "Disabled" } else { "Enabled" }; Concern = if($wifiSense -ne 0) { "medium" } else { "low" } }

# Tailored experiences
$tailored = (Get-ItemProperty "HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Privacy" -ErrorAction SilentlyContinue).TailoredExperiencesWithDiagnosticDataEnabled
$settings += [PSCustomObject]@{ Category = "Personalization"; Setting = "Tailored experiences"; Value = if($tailored -eq 0) { "Disabled" } else { "Enabled" }; Concern = if($tailored -ne 0) { "medium" } else { "low" } }

$settings`;

  const result = await runPowerShell(command, { timeout: 10000 });
  if (!result.success) throw new Error(`Failed to get privacy settings: ${result.error}`);

  const rawSettings = Array.isArray(result.data) ? result.data : result.data ? [result.data] : [];

  const settings: PrivacySetting[] = rawSettings.map((s: Record<string, unknown>) => ({
    category: String(s.Category || ""),
    setting: String(s.Setting || ""),
    value: String(s.Value || "Unknown"),
    concern: String(s.Concern || "low") as PrivacySetting["concern"],
  }));

  const highConcernCount = settings.filter((s) => s.concern === "high").length;
  const mediumConcernCount = settings.filter((s) => s.concern === "medium").length;

  const recommendations: string[] = [];

  const highConcern = settings.filter((s) => s.concern === "high");
  for (const s of highConcern) {
    recommendations.push(`🔴 ${s.setting}: ${s.value}. Consider reducing for better privacy.`);
  }

  const mediumConcern = settings.filter((s) => s.concern === "medium");
  if (mediumConcern.length > 0) {
    recommendations.push(`⚠️ ${mediumConcern.length} setting(s) at medium privacy concern: ${mediumConcern.map((s) => s.setting).join(", ")}`);
  }

  if (highConcernCount === 0 && mediumConcernCount === 0) {
    recommendations.push("Privacy settings are well-configured. Minimal data sharing enabled.");
  }

  return {
    settings,
    highConcernCount,
    summary: [
      `Privacy Settings: ${highConcernCount} high concern | ${mediumConcernCount} medium | ${settings.length - highConcernCount - mediumConcernCount} low`,
      "",
      ...settings.map((s) => {
        const icon = s.concern === "high" ? "🔴" : s.concern === "medium" ? "⚠️" : "✓";
        return `  ${icon} [${s.category}] ${s.setting}: ${s.value}`;
      }),
    ].join("\n"),
    recommendations,
  };
}
