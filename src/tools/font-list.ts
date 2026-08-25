import { runPowerShell } from "../powershell.js";

interface FontInfo {
  name: string;
  family: string;
  style: string;
  file: string;
}

interface FontListResult {
  fonts: FontInfo[];
  totalCount: number;
  families: number;
  summary: string;
  recommendations: string[];
}

export async function fontList(params?: { search?: string }): Promise<FontListResult> {
  const { search } = params || {};

  const searchFilter = search
    ? `| Where-Object { $_.Name -like "*${search}*" }`
    : "";

  const command = `Add-Type -AssemblyName System.Drawing
$fontCollection = New-Object System.Drawing.Text.InstalledFontCollection
$families = $fontCollection.Families

$fonts = @()
foreach ($fam in $families) {
  $styles = @()
  if ($fam.IsStyleAvailable([System.Drawing.FontStyle]::Regular)) { $styles += "Regular" }
  if ($fam.IsStyleAvailable([System.Drawing.FontStyle]::Bold)) { $styles += "Bold" }
  if ($fam.IsStyleAvailable([System.Drawing.FontStyle]::Italic)) { $styles += "Italic" }

  $fonts += [PSCustomObject]@{
    Name = $fam.Name
    Family = $fam.Name
    Style = ($styles -join ", ")
  }
}

# Get font files from registry for file path info
$regFonts = Get-ItemProperty "HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Fonts" -ErrorAction SilentlyContinue

$fonts ${searchFilter} | Sort-Object Name | Select-Object -First 50 | ForEach-Object {
  $fontFile = ""
  if ($regFonts) {
    $match = $regFonts.PSObject.Properties | Where-Object { $_.Name -like "$($_.Name)*" } | Select-Object -First 1
    if ($match) { $fontFile = $match.Value }
  }
  [PSCustomObject]@{
    Name = $_.Name
    Family = $_.Family
    Style = $_.Style
    File = $fontFile
  }
}`;

  const result = await runPowerShell(command, { timeout: 15000 });
  if (!result.success) throw new Error(`Failed to list fonts: ${result.error}`);

  const rawFonts = Array.isArray(result.data) ? result.data : result.data ? [result.data] : [];

  const fonts: FontInfo[] = rawFonts.map((f: Record<string, unknown>) => ({
    name: String(f.Name || ""),
    family: String(f.Family || ""),
    style: String(f.Style || ""),
    file: String(f.File || ""),
  }));

  const familySet = new Set(fonts.map((f) => f.family));

  const recommendations: string[] = [];

  if (fonts.length > 300) {
    recommendations.push(`${fonts.length} fonts installed — very large font library. Can slow app startup and font menus. Remove unused fonts.`);
  } else if (fonts.length > 150) {
    recommendations.push(`${fonts.length} fonts installed. Consider removing unused fonts for cleaner font menus.`);
  }

  if (search && fonts.length === 0) {
    recommendations.push(`No fonts matching "${search}" found.`);
  }

  if (recommendations.length === 0) {
    recommendations.push("Font collection looks normal.");
  }

  return {
    fonts,
    totalCount: fonts.length,
    families: familySet.size,
    summary: [
      `Fonts: ${fonts.length} installed | ${familySet.size} families${search ? ` (filtered: "${search}")` : ""}`,
      "",
      ...fonts.slice(0, 25).map((f) => `  - ${f.name} [${f.style}]`),
      fonts.length > 25 ? `  ... and ${fonts.length - 25} more` : "",
    ].filter(Boolean).join("\n"),
    recommendations,
  };
}
