import { runPowerShell } from "../powershell.js";

interface WslDistro {
  name: string;
  state: string;
  version: number;
  isDefault: boolean;
}

interface WslStatusResult {
  installed: boolean;
  distros: WslDistro[];
  defaultDistro: string | null;
  wslVersion: string | null;
  summary: string;
  recommendations: string[];
}

export async function wslStatus(): Promise<WslStatusResult> {
  // Check if WSL is installed
  const checkCommand = `$wsl = Get-Command wsl -ErrorAction SilentlyContinue; if ($wsl) { "installed" } else { "not-installed" }`;
  const checkResult = await runPowerShell(checkCommand, { parseJson: false });

  if (!checkResult.success || String(checkResult.data).trim() === "not-installed") {
    return {
      installed: false,
      distros: [],
      defaultDistro: null,
      wslVersion: null,
      summary: "WSL (Windows Subsystem for Linux) is not installed.",
      recommendations: [
        "WSL is not installed. Run 'wsl --install' in an elevated terminal to set it up.",
        "WSL 2 is recommended for better performance and full Linux kernel support.",
      ],
    };
  }

  // Get WSL version and list distros
  const versionCommand = `wsl --version 2>&1 | Select-Object -First 1`;
  const listCommand = `wsl --list --verbose 2>&1`;

  const [versionResult, listResult] = await Promise.all([
    runPowerShell(versionCommand, { parseJson: false, timeout: 10000 }),
    runPowerShell(listCommand, { parseJson: false, timeout: 10000 }),
  ]);

  // Parse WSL version
  let wslVersion: string | null = null;
  if (versionResult.success && versionResult.data) {
    const versionStr = String(versionResult.data).trim();
    const versionMatch = versionStr.match(/(\d+\.\d+\.\d+)/);
    if (versionMatch) {
      wslVersion = versionMatch[1];
    }
  }

  // Parse distro list
  const distros: WslDistro[] = [];
  let defaultDistro: string | null = null;

  if (listResult.success && listResult.data) {
    const output = String(listResult.data);
    // Clean up the Unicode output from wsl --list --verbose
    const cleanOutput = output.replace(/\0/g, "").trim();
    const lines = cleanOutput.split("\n").slice(1); // Skip header line

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;

      // Default distro is marked with * at the start
      const isDefault = trimmed.startsWith("*");
      const cleanLine = trimmed.replace(/^\*\s*/, "");

      // Parse: NAME STATE VERSION
      const parts = cleanLine.split(/\s+/).filter(Boolean);
      if (parts.length >= 2) {
        const name = parts[0];
        const state = parts[1] || "Unknown";
        const version = parseInt(parts[2], 10) || 2;

        distros.push({ name, state, version, isDefault });

        if (isDefault) {
          defaultDistro = name;
        }
      }
    }
  }

  // If no distros parsed but WSL is installed, it might have no distros
  if (distros.length === 0) {
    return {
      installed: true,
      distros: [],
      defaultDistro: null,
      wslVersion,
      summary: `WSL is installed${wslVersion ? ` (version ${wslVersion})` : ""} but no Linux distributions are configured.`,
      recommendations: [
        "No WSL distributions installed. Run 'wsl --install -d Ubuntu' to install Ubuntu.",
        "Other options: 'wsl --list --online' shows all available distributions.",
      ],
    };
  }

  // Build recommendations
  const recommendations: string[] = [];
  const runningDistros = distros.filter((d) => d.state === "Running");
  const stoppedDistros = distros.filter((d) => d.state === "Stopped");
  const v1Distros = distros.filter((d) => d.version === 1);

  if (v1Distros.length > 0) {
    recommendations.push(
      `${v1Distros.length} distro(s) using WSL 1: ${v1Distros.map((d) => d.name).join(", ")}. ` +
        `Consider converting to WSL 2 for better performance: 'wsl --set-version <distro> 2'`
    );
  }

  if (runningDistros.length > 2) {
    recommendations.push(
      `${runningDistros.length} distros running simultaneously. Each uses memory. ` +
        `Shut down unused ones with 'wsl --terminate <distro>' to free RAM.`
    );
  }

  if (runningDistros.length > 0) {
    recommendations.push(
      "Tip: Use 'wsl --shutdown' to stop all distros and free the vmmem memory allocation."
    );
  }

  if (recommendations.length === 0) {
    recommendations.push("WSL configuration looks good. No issues detected.");
  }

  // Build summary
  const summaryLines = [
    `WSL${wslVersion ? ` ${wslVersion}` : ""}: Installed`,
    `Distributions: ${distros.length} (${runningDistros.length} running, ${stoppedDistros.length} stopped)`,
    `Default: ${defaultDistro || "None set"}`,
    "",
    "Distros:",
    ...distros.map(
      (d) => `  - ${d.name} [WSL ${d.version}] — ${d.state}${d.isDefault ? " (default)" : ""}`
    ),
  ];

  return {
    installed: true,
    distros,
    defaultDistro,
    wslVersion,
    summary: summaryLines.join("\n"),
    recommendations,
  };
}
