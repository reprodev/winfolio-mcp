import { runPowerShell } from "../powershell.js";

interface RamModule {
  slot: string;
  capacity: string;
  capacityGB: number;
  speed: number;
  type: string;
  manufacturer: string;
  partNumber: string;
  formFactor: string;
}

interface RamDetailsResult {
  modules: RamModule[];
  totalGB: number;
  usedSlots: number;
  totalSlots: number;
  maxCapacityGB: number;
  upgradeable: boolean;
  summary: string;
  recommendations: string[];
}

export async function ramDetails(): Promise<RamDetailsResult> {
  const command = `# Get physical memory modules
$modules = Get-CimInstance -ClassName Win32_PhysicalMemory | ForEach-Object {
  $formFactor = switch([int]$_.FormFactor) {
    8 { "DIMM" }; 12 { "SO-DIMM" }; 0 { "Unknown" }; default { "Other ($($_.FormFactor))" }
  }
  $memType = switch([int]$_.SMBIOSMemoryType) {
    20 { "DDR" }; 21 { "DDR2" }; 24 { "DDR3" }; 26 { "DDR4" }; 34 { "DDR5" }; default { "Type $($_.SMBIOSMemoryType)" }
  }
  # Fallback for memory type
  if ($memType -like "Type 0") {
    $memType = switch([int]$_.MemoryType) {
      20 { "DDR" }; 21 { "DDR2" }; 22 { "DDR2" }; 24 { "DDR3" }; 26 { "DDR4" }; default { "Unknown" }
    }
  }

  [PSCustomObject]@{
    Slot = $_.DeviceLocator
    CapacityGB = [math]::Round($_.Capacity / 1GB, 1)
    Speed = $_.Speed
    Type = $memType
    Manufacturer = if($_.Manufacturer -and $_.Manufacturer -ne "Unknown") { $_.Manufacturer.Trim() } else { "" }
    PartNumber = if($_.PartNumber) { $_.PartNumber.Trim() } else { "" }
    FormFactor = $formFactor
  }
}

# Get total slots from PhysicalMemoryArray
$memArray = Get-CimInstance -ClassName Win32_PhysicalMemoryArray -ErrorAction SilentlyContinue
$totalSlots = if ($memArray) { [int]$memArray.MemoryDevices } else { 0 }
$maxCapacityGB = if ($memArray -and $memArray.MaxCapacity) { [math]::Round($memArray.MaxCapacity / 1MB, 0) } else { 0 }

[PSCustomObject]@{
  Modules = $modules
  TotalSlots = $totalSlots
  MaxCapacityGB = $maxCapacityGB
}`;

  const result = await runPowerShell(command, { timeout: 10000 });

  if (!result.success) {
    throw new Error(`Failed to get RAM details: ${result.error}`);
  }

  const data = result.data as Record<string, unknown>;
  const rawModules = Array.isArray(data.Modules) ? data.Modules : data.Modules ? [data.Modules] : [];
  const totalSlots = Number(data.TotalSlots) || 0;
  const maxCapacityGB = Number(data.MaxCapacityGB) || 0;

  const modules: RamModule[] = rawModules.map((m: Record<string, unknown>) => ({
    slot: String(m.Slot || ""),
    capacity: `${Number(m.CapacityGB) || 0}GB`,
    capacityGB: Number(m.CapacityGB) || 0,
    speed: Number(m.Speed) || 0,
    type: String(m.Type || "Unknown"),
    manufacturer: String(m.Manufacturer || ""),
    partNumber: String(m.PartNumber || ""),
    formFactor: String(m.FormFactor || "Unknown"),
  }));

  const totalGB = modules.reduce((sum, m) => sum + m.capacityGB, 0);
  const usedSlots = modules.length;
  const upgradeable = totalSlots > usedSlots || totalGB < maxCapacityGB;

  // Build recommendations
  const recommendations: string[] = [];

  if (upgradeable && totalSlots > usedSlots) {
    recommendations.push(
      `${totalSlots - usedSlots} RAM slot(s) available for upgrade. Currently using ${usedSlots}/${totalSlots} slots.`
    );
  }

  if (maxCapacityGB > 0 && totalGB < maxCapacityGB) {
    recommendations.push(
      `System supports up to ${maxCapacityGB}GB RAM (currently ${totalGB}GB). Upgrade possible.`
    );
  }

  // Check for mismatched speeds
  const speeds = [...new Set(modules.map((m) => m.speed).filter((s) => s > 0))];
  if (speeds.length > 1) {
    recommendations.push(
      `⚠️ Mixed RAM speeds detected (${speeds.join("MHz, ")}MHz). All modules run at the slowest speed. Consider matching.`
    );
  }

  // Check for mismatched capacities (affects dual-channel)
  const capacities = [...new Set(modules.map((m) => m.capacityGB))];
  if (capacities.length > 1 && modules.length > 1) {
    recommendations.push(
      "Mixed capacity modules — dual-channel mode may only apply to matched portions. Identical modules give best performance."
    );
  }

  if (totalGB < 8) {
    recommendations.push("⚠️ Only " + totalGB + "GB RAM — minimum for modern workloads. Consider upgrading to 16GB+.");
  } else if (totalGB >= 32) {
    recommendations.push(totalGB + "GB RAM — plenty for most workloads including VMs and heavy development.");
  }

  if (recommendations.length === 0) {
    recommendations.push("RAM configuration looks good.");
  }

  // Build summary
  const summaryLines = [
    `RAM: ${totalGB}GB total | ${usedSlots}/${totalSlots} slot(s) used | ${modules[0]?.type || "Unknown"} @ ${modules[0]?.speed || 0}MHz`,
    maxCapacityGB > 0 ? `Max supported: ${maxCapacityGB}GB | Upgradeable: ${upgradeable ? "Yes" : "No"}` : "",
    "",
    "Modules:",
    ...modules.map((m) => `  - ${m.slot}: ${m.capacity} ${m.type} @ ${m.speed}MHz (${m.formFactor})${m.manufacturer ? " [" + m.manufacturer + "]" : ""}`),
  ];

  return {
    modules,
    totalGB,
    usedSlots,
    totalSlots,
    maxCapacityGB,
    upgradeable,
    summary: summaryLines.filter(Boolean).join("\n"),
    recommendations,
  };
}
