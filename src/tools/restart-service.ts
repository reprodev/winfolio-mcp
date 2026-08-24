import { runPowerShell } from "../powershell.js";

interface RestartServiceResult {
  serviceName: string;
  displayName: string;
  previousStatus: string;
  currentStatus: string;
  summary: string;
  recommendations: string[];
}

// Services that require extra caution
const CRITICAL_SERVICES: Record<string, string> = {
  wuauserv: "Windows Update — restarting may interrupt pending updates",
  windefend: "Windows Defender — brief gap in real-time protection during restart",
  eventlog: "Windows Event Log — log entries during restart may be lost",
  lanmanserver: "Server service — active file shares will be briefly disconnected",
  lanmanworkstation: "Workstation service — network drives will be briefly disconnected",
  dnscache: "DNS Client — DNS resolution will briefly fail during restart",
  spooler: "Print Spooler — active print jobs may be lost",
  w32time: "Windows Time — time sync will be briefly interrupted",
};

export async function restartService(params: {
  name: string;
  action?: "restart" | "start" | "stop";
}): Promise<RestartServiceResult> {
  const { name, action = "restart" } = params;

  if (!name || name.trim().length === 0) {
    throw new Error("Service name is required.");
  }

  // Get current service status before acting
  const infoCommand = `Get-Service -Name "${name}" -ErrorAction Stop | Select-Object Name, DisplayName, Status | ForEach-Object { [PSCustomObject]@{ Name = $_.Name; DisplayName = $_.DisplayName; Status = $_.Status.ToString() } }`;

  const infoResult = await runPowerShell(infoCommand);

  if (!infoResult.success) {
    // Try searching by display name if exact name fails
    const searchCommand = `Get-Service | Where-Object { $_.DisplayName -like "*${name}*" -or $_.Name -like "*${name}*" } | Select-Object Name, DisplayName, Status | ForEach-Object { [PSCustomObject]@{ Name = $_.Name; DisplayName = $_.DisplayName; Status = $_.Status.ToString() } }`;
    const searchResult = await runPowerShell(searchCommand);

    if (!searchResult.success || !searchResult.data) {
      throw new Error(`Service '${name}' not found. Use services_status to list available services.`);
    }

    const matches = Array.isArray(searchResult.data) ? searchResult.data : [searchResult.data];
    if (matches.length > 1) {
      const matchList = matches
        .slice(0, 10)
        .map((s: Record<string, unknown>) => `  - ${s.Name} (${s.DisplayName}) [${s.Status}]`)
        .join("\n");
      throw new Error(
        `Multiple services match '${name}'. Please use the exact service name:\n${matchList}`
      );
    }

    // Use the single match
    const match = matches[0] as Record<string, unknown>;
    return restartService({ name: String(match.Name), action });
  }

  const serviceInfo = infoResult.data as Record<string, unknown>;
  const serviceName = String(serviceInfo.Name);
  const displayName = String(serviceInfo.DisplayName);
  const previousStatus = String(serviceInfo.Status);

  // Perform the action
  let actionCommand: string;
  switch (action) {
    case "start":
      if (previousStatus === "Running") {
        throw new Error(`Service '${displayName}' is already running.`);
      }
      actionCommand = `Start-Service -Name "${serviceName}" -ErrorAction Stop`;
      break;
    case "stop":
      if (previousStatus === "Stopped") {
        throw new Error(`Service '${displayName}' is already stopped.`);
      }
      actionCommand = `Stop-Service -Name "${serviceName}" -Force -ErrorAction Stop`;
      break;
    case "restart":
    default:
      if (previousStatus === "Stopped") {
        actionCommand = `Start-Service -Name "${serviceName}" -ErrorAction Stop`;
      } else {
        actionCommand = `Restart-Service -Name "${serviceName}" -Force -ErrorAction Stop`;
      }
      break;
  }

  const actionResult = await runPowerShell(actionCommand, { parseJson: false, timeout: 30000 });

  if (!actionResult.success) {
    throw new Error(
      `Failed to ${action} service '${displayName}': ${actionResult.error}. ` +
        `This may require elevated privileges — run WinPulse as Administrator.`
    );
  }

  // Verify new status
  const verifyResult = await runPowerShell(
    `(Get-Service -Name "${serviceName}").Status.ToString()`
  , { parseJson: false });

  const currentStatus = verifyResult.success ? String(verifyResult.data).trim() : "Unknown";

  // Build recommendations
  const recommendations: string[] = [];
  const lowerName = serviceName.toLowerCase();

  if (CRITICAL_SERVICES[lowerName]) {
    recommendations.push(`⚠️ ${CRITICAL_SERVICES[lowerName]}`);
  }

  if (currentStatus === "Running" && (action === "restart" || action === "start")) {
    recommendations.push("Service is running normally. Use services_status to verify ongoing health.");
  } else if (currentStatus === "Stopped" && action === "stop") {
    recommendations.push("Service stopped successfully. Dependent services may also have stopped.");
  } else if (currentStatus !== "Running" && action !== "stop") {
    recommendations.push(
      `Service status is '${currentStatus}' — it may still be starting. Check again in a few seconds with services_status.`
    );
  }

  if (recommendations.length === 0) {
    recommendations.push(`Service '${displayName}' ${action} completed.`);
  }

  const actionVerb = action === "restart" ? "Restarted" : action === "start" ? "Started" : "Stopped";
  const summary = [
    `✓ ${actionVerb} service '${displayName}' (${serviceName})`,
    `  Previous status: ${previousStatus}`,
    `  Current status: ${currentStatus}`,
  ].join("\n");

  return {
    serviceName,
    displayName,
    previousStatus,
    currentStatus,
    summary,
    recommendations,
  };
}
