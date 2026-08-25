import { runPowerShell } from "../powershell.js";

interface SetPowerPlanResult {
  success: boolean;
  previousPlan: string;
  newPlan: string;
  summary: string;
  recommendations: string[];
}

export async function setPowerPlan(params: {
  plan: "balanced" | "high_performance" | "power_saver" | "ultimate";
}): Promise<SetPowerPlanResult> {
  const { plan } = params;

  // Known power plan GUIDs
  const PLAN_GUIDS: Record<string, string> = {
    balanced: "381b4222-f694-41f0-9685-ff5bb260df2e",
    high_performance: "8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c",
    power_saver: "a1841308-3541-4fab-bc81-f71556f20b4a",
    ultimate: "e9a42b02-d5df-448d-aa00-03f14749eb61",
  };

  const guid = PLAN_GUIDS[plan];
  if (!guid) {
    throw new Error(`Unknown power plan: '${plan}'. Use: balanced, high_performance, power_saver, or ultimate.`);
  }

  // Get current plan first
  const currentCommand = `(powercfg /getactivescheme) -replace ".*\\((.+)\\).*",'$1'`;
  const currentResult = await runPowerShell(currentCommand, { parseJson: false });
  const previousPlan = currentResult.success ? String(currentResult.data).trim() : "Unknown";

  // Check if the requested plan exists
  const checkCommand = `powercfg /list | Select-String "${guid}"`;
  const checkResult = await runPowerShell(checkCommand, { parseJson: false });

  if (!checkResult.success || !checkResult.data) {
    // Plan doesn't exist — try to create Ultimate Performance if requested
    if (plan === "ultimate") {
      const createCommand = `powercfg /duplicatescheme e9a42b02-d5df-448d-aa00-03f14749eb61 2>$null; if (-not $?) { powercfg /duplicatescheme 8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c e9a42b02-d5df-448d-aa00-03f14749eb61 2>$null }`;
      await runPowerShell(createCommand, { parseJson: false });
    } else {
      throw new Error(`Power plan '${plan}' is not available on this system. Use 'balanced' or 'high_performance'.`);
    }
  }

  // Set the power plan
  const setCommand = `powercfg /setactive ${guid} 2>&1; if ($?) { "success" } else { "failed" }`;
  const setResult = await runPowerShell(setCommand, { parseJson: false });

  if (!setResult.success || String(setResult.data).trim() === "failed") {
    throw new Error(`Failed to set power plan to '${plan}'. It may not be available on this system.`);
  }

  const planNames: Record<string, string> = {
    balanced: "Balanced",
    high_performance: "High Performance",
    power_saver: "Power Saver",
    ultimate: "Ultimate Performance",
  };

  const newPlan = planNames[plan] || plan;

  return {
    success: true,
    previousPlan,
    newPlan,
    summary: `✓ Power plan changed: ${previousPlan} → ${newPlan}`,
    recommendations: [
      `Switched to ${newPlan} plan.`,
      plan === "high_performance" || plan === "ultimate"
        ? "Maximum performance — higher power consumption and heat. Good for desktops and plugged-in laptops."
        : plan === "power_saver"
          ? "Maximum battery life — CPU and peripherals throttled. Switch to Balanced when you need speed."
          : "Balanced mode — CPU scales with demand. Good default for most scenarios.",
    ],
  };
}
