import { runPowerShell } from "../powershell.js";

interface WindowsFeature {
  name: string;
  displayName: string;
  state: "Enabled" | "Disabled" | "Partially";
}

interface WindowsFeaturesResult {
  features: WindowsFeature[];
  enabledCount: number;
  summary: string;
  recommendations: string[];
}

// Key optional features developers care about
const DEV_FEATURES = [
  "Microsoft-Hyper-V-All",
  "Microsoft-Windows-Subsystem-Linux",
  "VirtualMachinePlatform",
  "Containers",
  "Microsoft-Hyper-V",
  "HypervisorPlatform",
  "IIS-WebServerRole",
  "NetFx3",
  "NetFx4-AdvSrvs",
  "TelnetClient",
  "TFTP",
  "Windows-Defender-ApplicationGuard",
  "Containers-DisposableClientVM",
  "SandboxHost",
  "Microsoft-RemoteDesktopConnection",
];

export async function windowsFeatures(): Promise<WindowsFeaturesResult> {
  const command = `Get-WindowsOptionalFeature -Online -ErrorAction SilentlyContinue |
  Where-Object { $_.FeatureName -in @(${DEV_FEATURES.map((f) => `'${f}'`).join(",")}) -or $_.State -eq 'Enabled' } |
  Sort-Object @{Expression={$_.State -eq 'Enabled'}; Descending=$true}, FeatureName |
  Select-Object -First 40 |
  ForEach-Object {
    [PSCustomObject]@{
      Name = $_.FeatureName
      DisplayName = if($_.DisplayName) { $_.DisplayName } else { $_.FeatureName }
      State = $_.State.ToString()
    }
  }`;

  const result = await runPowerShell(command, { timeout: 30000 });
  if (!result.success) throw new Error(`Failed to get Windows features: ${result.error}`);

  const rawFeatures = Array.isArray(result.data) ? result.data : result.data ? [result.data] : [];

  const features: WindowsFeature[] = rawFeatures.map((f: Record<string, unknown>) => ({
    name: String(f.Name || ""),
    displayName: String(f.DisplayName || ""),
    state: String(f.State || "Disabled") as WindowsFeature["state"],
  }));

  const enabledCount = features.filter((f) => f.state === "Enabled").length;

  const recommendations: string[] = [];

  // Check for dev-relevant features
  const wsl = features.find((f) => f.name === "Microsoft-Windows-Subsystem-Linux");
  const hyperv = features.find((f) => f.name.startsWith("Microsoft-Hyper-V"));
  const vmPlatform = features.find((f) => f.name === "VirtualMachinePlatform");
  const sandbox = features.find((f) => f.name === "Containers-DisposableClientVM");

  if (wsl && wsl.state !== "Enabled") {
    recommendations.push("WSL feature is disabled. Enable with: dism /online /enable-feature /featurename:Microsoft-Windows-Subsystem-Linux");
  }

  if (vmPlatform && vmPlatform.state !== "Enabled" && wsl?.state === "Enabled") {
    recommendations.push("VirtualMachinePlatform is disabled — needed for WSL 2. Enable it for better WSL performance.");
  }

  if (sandbox && sandbox.state !== "Enabled") {
    recommendations.push("Windows Sandbox is available but disabled. Useful for testing untrusted software safely.");
  }

  if (hyperv && hyperv.state === "Enabled") {
    recommendations.push("Hyper-V is enabled. Note: this prevents some other hypervisors (VirtualBox, VMware) from running in certain modes.");
  }

  if (recommendations.length === 0) {
    recommendations.push("Windows optional features are configured appropriately for development.");
  }

  return {
    features,
    enabledCount,
    summary: [
      `Windows Features: ${enabledCount} enabled / ${features.length} listed`,
      "",
      "Enabled:",
      ...features.filter((f) => f.state === "Enabled").slice(0, 15).map((f) => `  ✓ ${f.displayName}`),
      "",
      "Disabled (dev-relevant):",
      ...features.filter((f) => f.state !== "Enabled" && DEV_FEATURES.includes(f.name)).map((f) => `  ○ ${f.displayName}`),
    ].join("\n"),
    recommendations,
  };
}
