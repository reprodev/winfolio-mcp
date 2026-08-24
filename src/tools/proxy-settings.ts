import { runPowerShell } from "../powershell.js";

interface ProxySettingsResult {
  systemProxy: { enabled: boolean; server: string; bypass: string; autoDetect: boolean; pacUrl: string | null };
  envProxy: { http: string | null; https: string | null; noProxy: string | null };
  summary: string;
  recommendations: string[];
}

export async function proxySettings(): Promise<ProxySettingsResult> {
  const command = `# System proxy settings (Internet Options / WinHTTP)
$regKey = "HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Internet Settings"
$settings = Get-ItemProperty $regKey -ErrorAction SilentlyContinue

$proxyEnabled = [bool]$settings.ProxyEnable
$proxyServer = if($settings.ProxyServer) { $settings.ProxyServer } else { "" }
$proxyBypass = if($settings.ProxyOverride) { $settings.ProxyOverride } else { "" }
$autoDetect = [bool]$settings.AutoDetect
$autoConfigUrl = if($settings.AutoConfigURL) { $settings.AutoConfigURL } else { $null }

# Environment variable proxies
$httpProxy = [Environment]::GetEnvironmentVariable("HTTP_PROXY", "User")
if (-not $httpProxy) { $httpProxy = [Environment]::GetEnvironmentVariable("http_proxy", "User") }
$httpsProxy = [Environment]::GetEnvironmentVariable("HTTPS_PROXY", "User")
if (-not $httpsProxy) { $httpsProxy = [Environment]::GetEnvironmentVariable("https_proxy", "User") }
$noProxy = [Environment]::GetEnvironmentVariable("NO_PROXY", "User")
if (-not $noProxy) { $noProxy = [Environment]::GetEnvironmentVariable("no_proxy", "User") }

[PSCustomObject]@{
  ProxyEnabled = $proxyEnabled
  ProxyServer = $proxyServer
  ProxyBypass = $proxyBypass
  AutoDetect = $autoDetect
  PacUrl = $autoConfigUrl
  HttpProxy = $httpProxy
  HttpsProxy = $httpsProxy
  NoProxy = $noProxy
}`;

  const result = await runPowerShell(command, { timeout: 5000 });
  if (!result.success) throw new Error(`Failed to get proxy settings: ${result.error}`);

  const data = result.data as Record<string, unknown>;

  const info: ProxySettingsResult = {
    systemProxy: {
      enabled: Boolean(data.ProxyEnabled),
      server: String(data.ProxyServer || ""),
      bypass: String(data.ProxyBypass || ""),
      autoDetect: Boolean(data.AutoDetect),
      pacUrl: data.PacUrl ? String(data.PacUrl) : null,
    },
    envProxy: {
      http: data.HttpProxy ? String(data.HttpProxy) : null,
      https: data.HttpsProxy ? String(data.HttpsProxy) : null,
      noProxy: data.NoProxy ? String(data.NoProxy) : null,
    },
    summary: "",
    recommendations: [],
  };

  const recommendations: string[] = [];

  if (info.systemProxy.enabled) {
    recommendations.push(`System proxy active: ${info.systemProxy.server}. All HTTP traffic routes through this proxy.`);
  }

  if (info.systemProxy.autoDetect) {
    recommendations.push("WPAD auto-detect is enabled. This can slow initial connections. Disable if not on a corporate network.");
  }

  if (info.systemProxy.pacUrl) {
    recommendations.push(`PAC file configured: ${info.systemProxy.pacUrl}`);
  }

  if (info.envProxy.http || info.envProxy.https) {
    recommendations.push(`Environment proxy vars set: HTTP_PROXY=${info.envProxy.http || "not set"}, HTTPS_PROXY=${info.envProxy.https || "not set"}`);
  }

  if (!info.systemProxy.enabled && !info.envProxy.http && !info.systemProxy.pacUrl) {
    recommendations.push("No proxy configured. Direct internet access.");
  }

  // Check for proxy/no-proxy mismatch
  if ((info.envProxy.http || info.envProxy.https) && !info.envProxy.noProxy) {
    recommendations.push("⚠️ Proxy env vars set but NO_PROXY is empty. Localhost and internal services may be sent through proxy.");
  }

  info.recommendations = recommendations;
  info.summary = [
    `System Proxy: ${info.systemProxy.enabled ? "Enabled (" + info.systemProxy.server + ")" : "Disabled"}`,
    `  Auto-detect (WPAD): ${info.systemProxy.autoDetect ? "Yes" : "No"}`,
    info.systemProxy.pacUrl ? `  PAC URL: ${info.systemProxy.pacUrl}` : "",
    info.systemProxy.bypass ? `  Bypass: ${info.systemProxy.bypass}` : "",
    "",
    "Environment Variables:",
    `  HTTP_PROXY: ${info.envProxy.http || "not set"}`,
    `  HTTPS_PROXY: ${info.envProxy.https || "not set"}`,
    `  NO_PROXY: ${info.envProxy.noProxy || "not set"}`,
  ].filter(Boolean).join("\n");

  return info;
}
