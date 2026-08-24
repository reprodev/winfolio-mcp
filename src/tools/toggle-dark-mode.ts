import { runPowerShell } from "../powershell.js";

interface ToggleDarkModeResult {
  newMode: "dark" | "light";
  previousMode: "dark" | "light";
  summary: string;
  recommendations: string[];
}

export async function toggleDarkMode(params?: {
  mode?: "dark" | "light" | "toggle";
}): Promise<ToggleDarkModeResult> {
  const { mode = "toggle" } = params || {};

  // Get current theme setting
  const currentCommand = `$key = "HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize"
$appsTheme = (Get-ItemProperty -Path $key -ErrorAction SilentlyContinue).AppsUseLightTheme
$systemTheme = (Get-ItemProperty -Path $key -ErrorAction SilentlyContinue).SystemUsesLightTheme
[PSCustomObject]@{
  AppsLight = $appsTheme
  SystemLight = $systemTheme
}`;

  const currentResult = await runPowerShell(currentCommand);

  if (!currentResult.success) {
    throw new Error(`Failed to read current theme: ${currentResult.error}`);
  }

  const current = currentResult.data as Record<string, unknown>;
  const isCurrentlyLight = Number(current.AppsLight) === 1;
  const previousMode: "dark" | "light" = isCurrentlyLight ? "light" : "dark";

  // Determine target mode
  let targetLight: boolean;
  switch (mode) {
    case "dark":
      targetLight = false;
      break;
    case "light":
      targetLight = true;
      break;
    case "toggle":
    default:
      targetLight = !isCurrentlyLight;
      break;
  }

  const newMode: "dark" | "light" = targetLight ? "light" : "dark";

  // If already in the requested mode, just report
  if (newMode === previousMode && mode !== "toggle") {
    return {
      newMode,
      previousMode,
      summary: `Windows is already in ${newMode} mode. No change needed.`,
      recommendations: [`System is already in ${newMode} mode.`],
    };
  }

  // Apply the theme change
  const themeValue = targetLight ? 1 : 0;
  const applyCommand = `$key = "HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize"
Set-ItemProperty -Path $key -Name "AppsUseLightTheme" -Value ${themeValue} -Type DWord -Force
Set-ItemProperty -Path $key -Name "SystemUsesLightTheme" -Value ${themeValue} -Type DWord -Force
Write-Output "applied"`;

  const applyResult = await runPowerShell(applyCommand, { parseJson: false });

  if (!applyResult.success) {
    throw new Error(`Failed to toggle dark mode: ${applyResult.error}`);
  }

  return {
    newMode,
    previousMode,
    summary: `✓ Switched from ${previousMode} mode to ${newMode} mode`,
    recommendations: [
      `Windows theme changed to ${newMode} mode (both apps and system).`,
      "Some apps may need to be restarted to reflect the change.",
      "To switch back, run this tool again or use Settings > Personalization > Colors.",
    ],
  };
}
