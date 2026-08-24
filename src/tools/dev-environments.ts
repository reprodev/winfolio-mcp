import { runPowerShell } from "../powershell.js";

interface SdkInfo {
  name: string;
  version: string;
  path: string;
  status: "installed" | "not-found";
}

interface DevEnvironmentsResult {
  sdks: SdkInfo[];
  installedCount: number;
  summary: string;
  recommendations: string[];
}

export async function devEnvironments(): Promise<DevEnvironmentsResult> {
  // Check for common development SDKs/runtimes
  const command = `$sdks = @()

# Node.js
$node = Get-Command node -ErrorAction SilentlyContinue
if ($node) {
  $ver = node --version 2>$null
  $sdks += [PSCustomObject]@{ Name = "Node.js"; Version = $ver; Path = $node.Source; Status = "installed" }
} else {
  $sdks += [PSCustomObject]@{ Name = "Node.js"; Version = ""; Path = ""; Status = "not-found" }
}

# npm
$npm = Get-Command npm -ErrorAction SilentlyContinue
if ($npm) {
  $ver = npm --version 2>$null
  $sdks += [PSCustomObject]@{ Name = "npm"; Version = $ver; Path = $npm.Source; Status = "installed" }
}

# pnpm
$pnpm = Get-Command pnpm -ErrorAction SilentlyContinue
if ($pnpm) {
  $ver = pnpm --version 2>$null
  $sdks += [PSCustomObject]@{ Name = "pnpm"; Version = $ver; Path = $pnpm.Source; Status = "installed" }
}

# Python
$python = Get-Command python -ErrorAction SilentlyContinue
if ($python) {
  $ver = python --version 2>&1
  $sdks += [PSCustomObject]@{ Name = "Python"; Version = $ver -replace "Python ",""; Path = $python.Source; Status = "installed" }
} else {
  $sdks += [PSCustomObject]@{ Name = "Python"; Version = ""; Path = ""; Status = "not-found" }
}

# pip
$pip = Get-Command pip -ErrorAction SilentlyContinue
if ($pip) {
  $ver = pip --version 2>$null
  $pipVer = if ($ver -match "(\\d+\\.\\d+\\.\\d+)") { $Matches[1] } else { "" }
  $sdks += [PSCustomObject]@{ Name = "pip"; Version = $pipVer; Path = $pip.Source; Status = "installed" }
}

# .NET SDK
$dotnet = Get-Command dotnet -ErrorAction SilentlyContinue
if ($dotnet) {
  $ver = dotnet --version 2>$null
  $sdks += [PSCustomObject]@{ Name = ".NET SDK"; Version = $ver; Path = $dotnet.Source; Status = "installed" }
} else {
  $sdks += [PSCustomObject]@{ Name = ".NET SDK"; Version = ""; Path = ""; Status = "not-found" }
}

# Java
$java = Get-Command java -ErrorAction SilentlyContinue
if ($java) {
  $ver = java -version 2>&1 | Select-Object -First 1
  $javaVer = if ($ver -match '"([^"]+)"') { $Matches[1] } else { $ver }
  $sdks += [PSCustomObject]@{ Name = "Java"; Version = $javaVer; Path = $java.Source; Status = "installed" }
} else {
  $sdks += [PSCustomObject]@{ Name = "Java"; Version = ""; Path = ""; Status = "not-found" }
}

# Go
$go = Get-Command go -ErrorAction SilentlyContinue
if ($go) {
  $ver = go version 2>$null
  $goVer = if ($ver -match "go(\\d+\\.\\d+\\.?\\d*)") { $Matches[1] } else { $ver }
  $sdks += [PSCustomObject]@{ Name = "Go"; Version = $goVer; Path = $go.Source; Status = "installed" }
} else {
  $sdks += [PSCustomObject]@{ Name = "Go"; Version = ""; Path = ""; Status = "not-found" }
}

# Rust
$rustc = Get-Command rustc -ErrorAction SilentlyContinue
if ($rustc) {
  $ver = rustc --version 2>$null
  $rustVer = if ($ver -match "(\\d+\\.\\d+\\.\\d+)") { $Matches[1] } else { $ver }
  $sdks += [PSCustomObject]@{ Name = "Rust"; Version = $rustVer; Path = $rustc.Source; Status = "installed" }
} else {
  $sdks += [PSCustomObject]@{ Name = "Rust"; Version = ""; Path = ""; Status = "not-found" }
}

# cargo
$cargo = Get-Command cargo -ErrorAction SilentlyContinue
if ($cargo) {
  $ver = cargo --version 2>$null
  $cargoVer = if ($ver -match "(\\d+\\.\\d+\\.\\d+)") { $Matches[1] } else { $ver }
  $sdks += [PSCustomObject]@{ Name = "cargo"; Version = $cargoVer; Path = $cargo.Source; Status = "installed" }
}

# Git
$git = Get-Command git -ErrorAction SilentlyContinue
if ($git) {
  $ver = git --version 2>$null
  $gitVer = if ($ver -match "(\\d+\\.\\d+\\.\\d+)") { $Matches[1] } else { $ver }
  $sdks += [PSCustomObject]@{ Name = "Git"; Version = $gitVer; Path = $git.Source; Status = "installed" }
}

# Docker
$docker = Get-Command docker -ErrorAction SilentlyContinue
if ($docker) {
  $ver = docker --version 2>$null
  $dockerVer = if ($ver -match "(\\d+\\.\\d+\\.\\d+)") { $Matches[1] } else { $ver }
  $sdks += [PSCustomObject]@{ Name = "Docker"; Version = $dockerVer; Path = $docker.Source; Status = "installed" }
}

# PowerShell (version)
$sdks += [PSCustomObject]@{ Name = "PowerShell"; Version = $PSVersionTable.PSVersion.ToString(); Path = (Get-Command powershell).Source; Status = "installed" }

$sdks`;

  const result = await runPowerShell(command, { timeout: 30000 });

  if (!result.success) {
    throw new Error(`Failed to detect dev environments: ${result.error}`);
  }

  const rawSdks = Array.isArray(result.data) ? result.data : result.data ? [result.data] : [];

  const sdks: SdkInfo[] = rawSdks.map((s: Record<string, unknown>) => ({
    name: String(s.Name || ""),
    version: String(s.Version || "").trim(),
    path: String(s.Path || ""),
    status: String(s.Status || "not-found") as "installed" | "not-found",
  }));

  const installedCount = sdks.filter((s) => s.status === "installed").length;

  // Build recommendations
  const recommendations: string[] = [];
  const notFound = sdks.filter((s) => s.status === "not-found");

  if (notFound.length > 0) {
    recommendations.push(
      `Not installed: ${notFound.map((s) => s.name).join(", ")}. Install if needed for your projects.`
    );
  }

  // Check for potentially outdated versions (rough heuristics)
  for (const sdk of sdks) {
    if (sdk.status !== "installed") continue;
    if (sdk.name === "Node.js" && sdk.version) {
      const major = parseInt(sdk.version.replace("v", ""), 10);
      if (major < 18) {
        recommendations.push(`Node.js ${sdk.version} — consider upgrading to v20+ LTS for security and performance.`);
      }
    }
    if (sdk.name === "Python" && sdk.version) {
      const parts = sdk.version.split(".");
      const major = parseInt(parts[0], 10);
      const minor = parseInt(parts[1], 10);
      if (major === 3 && minor < 10) {
        recommendations.push(`Python ${sdk.version} — consider upgrading to 3.11+ for better performance.`);
      }
    }
  }

  if (recommendations.length === 0) {
    recommendations.push("Development environment looks well-configured. All detected SDKs are reasonably up to date.");
  }

  // Build summary
  const installed = sdks.filter((s) => s.status === "installed");
  const summaryLines = [
    `Development Environments: ${installedCount} SDK(s)/runtime(s) detected`,
    "",
    ...installed.map((s) => `  ✓ ${s.name} ${s.version}`),
    ...notFound.map((s) => `  ○ ${s.name} — not installed`),
  ];

  return {
    sdks,
    installedCount,
    summary: summaryLines.join("\n"),
    recommendations,
  };
}
