import { runPowerShell } from "../powershell.js";

interface WslDisk {
  distro: string;
  vhdPath: string;
  vhdSizeMB: number;
  actualUsageMB: number | null;
  wastedMB: number | null;
}

interface WslDiskUsageResult {
  installed: boolean;
  disks: WslDisk[];
  totalVhdGB: number;
  summary: string;
  recommendations: string[];
}

export async function wslDiskUsage(): Promise<WslDiskUsageResult> {
  const command = `$wsl = Get-Command wsl -ErrorAction SilentlyContinue
if (-not $wsl) {
  [PSCustomObject]@{ Installed = $false; Disks = @() }
} else {
  $disks = @()

  # Find WSL VHD files
  $basePaths = @(
    "$env:LOCALAPPDATA\\Packages",
    "$env:LOCALAPPDATA\\Docker\\wsl"
  )

  foreach ($base in $basePaths) {
    if (-not (Test-Path $base)) { continue }
    Get-ChildItem -Path $base -Filter "ext4.vhdx" -Recurse -Force -ErrorAction SilentlyContinue | ForEach-Object {
      $vhdPath = $_.FullName
      $vhdSizeMB = [math]::Round($_.Length / 1MB, 1)

      # Try to determine which distro
      $distro = "Unknown"
      if ($vhdPath -match "Packages\\\\([^\\\\]+)\\\\") {
        $pkgName = $Matches[1]
        if ($pkgName -match "Ubuntu") { $distro = "Ubuntu" }
        elseif ($pkgName -match "Debian") { $distro = "Debian" }
        elseif ($pkgName -match "kali") { $distro = "Kali" }
        elseif ($pkgName -match "SUSE") { $distro = "openSUSE" }
        elseif ($pkgName -match "Fedora") { $distro = "Fedora" }
        else { $distro = $pkgName.Split(".")[-1] }
      } elseif ($vhdPath -match "Docker") {
        $distro = "Docker Desktop"
      }

      $disks += [PSCustomObject]@{
        Distro = $distro
        VhdPath = $vhdPath
        VhdSizeMB = $vhdSizeMB
        ActualUsageMB = $null
        WastedMB = $null
      }
    }
  }

  # Also check standard distro location
  $distroBase = "$env:LOCALAPPDATA\\lxss"
  if (Test-Path $distroBase) {
    Get-ChildItem -Path $distroBase -Filter "ext4.vhdx" -Recurse -Force -ErrorAction SilentlyContinue | ForEach-Object {
      $disks += [PSCustomObject]@{
        Distro = "WSL Default"
        VhdPath = $_.FullName
        VhdSizeMB = [math]::Round($_.Length / 1MB, 1)
        ActualUsageMB = $null
        WastedMB = $null
      }
    }
  }

  [PSCustomObject]@{ Installed = $true; Disks = $disks }
}`;

  const result = await runPowerShell(command, { timeout: 15000 });
  if (!result.success) throw new Error(`Failed to get WSL disk usage: ${result.error}`);

  const data = result.data as Record<string, unknown>;

  if (!Boolean(data.Installed)) {
    return {
      installed: false, disks: [], totalVhdGB: 0,
      summary: "WSL is not installed.",
      recommendations: ["WSL not installed. Run 'wsl --install' if needed."],
    };
  }

  const rawDisks = Array.isArray(data.Disks) ? data.Disks : data.Disks ? [data.Disks] : [];
  const disks: WslDisk[] = rawDisks.map((d: Record<string, unknown>) => ({
    distro: String(d.Distro || "Unknown"),
    vhdPath: String(d.VhdPath || ""),
    vhdSizeMB: Number(d.VhdSizeMB) || 0,
    actualUsageMB: null,
    wastedMB: null,
  }));

  const totalVhdGB = disks.reduce((s, d) => s + d.vhdSizeMB, 0) / 1024;

  const recommendations: string[] = [];

  if (disks.length === 0) {
    recommendations.push("No WSL VHD files found. Distros may not be installed yet.");
  }

  for (const disk of disks) {
    if (disk.vhdSizeMB > 20000) {
      recommendations.push(
        `${disk.distro} VHD is ${(disk.vhdSizeMB / 1024).toFixed(1)}GB. Compact with: wsl --shutdown && Optimize-VHD -Path "${disk.vhdPath}" -Mode Full`
      );
    }
  }

  if (totalVhdGB > 50) {
    recommendations.push(`WSL VHDs total ${totalVhdGB.toFixed(1)}GB. Shut down WSL and compact VHDs to reclaim space.`);
  }

  if (recommendations.length === 0) {
    recommendations.push("WSL disk usage looks reasonable.");
  }

  return {
    installed: true,
    disks,
    totalVhdGB,
    summary: [
      `WSL Disk Usage: ${disks.length} VHD(s) | ${totalVhdGB.toFixed(1)}GB total on-disk`,
      "",
      ...disks.map((d) => `  - ${d.distro}: ${(d.vhdSizeMB / 1024).toFixed(1)}GB`),
      "",
      "Tip: VHDs grow but don't shrink automatically. Use 'wsl --shutdown' + Optimize-VHD to reclaim space.",
    ].join("\n"),
    recommendations,
  };
}
