import { z } from "zod";
import { systemOverview } from "./system-overview.js";
import { topProcesses } from "./top-processes.js";
import { portCheck } from "./port-check.js";
import { servicesStatus } from "./services-status.js";
import { eventLogErrors } from "./event-log-errors.js";
import { diskUsage } from "./disk-usage.js";
import { startupPrograms } from "./startup-programs.js";
import { killProcess } from "./kill-process.js";
import { restartService } from "./restart-service.js";
import { freePort } from "./free-port.js";
import { clearTempFiles } from "./clear-temp-files.js";
import { networkInfo } from "./network-info.js";
import { gpuStatus } from "./gpu-status.js";
import { dockerStatus } from "./docker-status.js";
import { wslStatus } from "./wsl-status.js";
import { installedSoftware } from "./installed-software.js";
import { windowsUpdates } from "./windows-updates.js";
import { batteryStatus } from "./battery-status.js";
import { scheduledTasks } from "./scheduled-tasks.js";
import { firewallStatus } from "./firewall-status.js";
import { uptimeHistory } from "./uptime-history.js";
import { performanceBaseline } from "./performance-baseline.js";
import { ollamaModels } from "./ollama-models.js";
import { toastNotify } from "./toast-notify.js";
import { systemReport } from "./system-report.js";
import { bluetoothDevices } from "./bluetooth-devices.js";
import { audioDevices } from "./audio-devices.js";
import { displayInfo } from "./display-info.js";
import { environmentVariables } from "./environment-variables.js";
import { certificateStore } from "./certificate-store.js";
import { gitRepos } from "./git-repos.js";
import { devEnvironments } from "./dev-environments.js";
import { npmGlobalPackages } from "./npm-global-packages.js";
import { vscodeExtensions } from "./vscode-extensions.js";
import { openShares } from "./open-shares.js";
import { userAccounts } from "./user-accounts.js";
import { defenderStatus } from "./defender-status.js";
import { flushDns } from "./flush-dns.js";
import { emptyRecycleBin } from "./empty-recycle-bin.js";
import { toggleDarkMode } from "./toggle-dark-mode.js";
import { systemRestorePoints } from "./system-restore-points.js";
import { memoryLeaks } from "./memory-leaks.js";
import { crashDumps } from "./crash-dumps.js";
import { pendingReboots } from "./pending-reboots.js";
import { slowBootAnalysis } from "./slow-boot-analysis.js";
import { largeFiles } from "./large-files.js";
import { duplicateFiles } from "./duplicate-files.js";
import { wifiNetworks } from "./wifi-networks.js";
import { hostsFile } from "./hosts-file.js";
import { activeConnections } from "./active-connections.js";
import { thermalStatus } from "./thermal-status.js";
import { ramDetails } from "./ram-details.js";
import { biosInfo } from "./bios-info.js";
import { clipboardHistory } from "./clipboard-history.js";
import { recentFiles } from "./recent-files.js";
import { powerPlan } from "./power-plan.js";
import { windowsLicense } from "./windows-license.js";
import { virtualMemory } from "./virtual-memory.js";
import { timeSync } from "./time-sync.js";
import { systemErrors } from "./system-errors.js";
import { sshKeys } from "./ssh-keys.js";
import { wslDiskUsage } from "./wsl-disk-usage.js";
import { localhostServers } from "./localhost-servers.js";
import { dotnetSdks } from "./dotnet-sdks.js";
import { windowsFeatures } from "./windows-features.js";
import { startupImpact } from "./startup-impact.js";
import { driverIssues } from "./driver-issues.js";
import { windowsSearch } from "./windows-search.js";
import { vpnStatus } from "./vpn-status.js";
import { proxySettings } from "./proxy-settings.js";
import { networkSpeed } from "./network-speed.js";
import { bitlockerStatus } from "./bitlocker-status.js";
import { exploitProtection } from "./exploit-protection.js";
import { privacySettings } from "./privacy-settings.js";
import { powershellProfile } from "./powershell-profile.js";
import { startupServices } from "./startup-services.js";
import { fontList } from "./font-list.js";
import { usbDevices } from "./usb-devices.js";
import { diskHealth } from "./disk-health.js";
import { taskManagerSummary } from "./task-manager-summary.js";
import { screenRecording } from "./screen-recording.js";
import { restartComputer } from "./restart-computer.js";
import { disableStartupItem } from "./disable-startup-item.js";
import { createRestorePoint } from "./create-restore-point.js";
import { setPowerPlan } from "./set-power-plan.js";

/**
 * Unified tool definition interface.
 * Both MCP and HTTP transports consume this registry.
 */
export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, z.ZodTypeAny>;
  handler: (params: Record<string, unknown>) => Promise<ToolResponse>;
  /** Tool category: "diagnostic" (default, read-only) or "action" (write operations, requires --allow-actions) */
  category?: "diagnostic" | "action";
}

export interface ToolResponse {
  summary: string;
  recommendations: string[];
  data: unknown;
}

/**
 * Format a ToolResponse into a readable markdown string for MCP output.
 */
export function formatToolResponse(toolName: string, response: ToolResponse): string {
  const title = toolName.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  const lines = [
    `## ${title}`,
    "",
    response.summary,
    "",
    "## Recommendations",
    ...response.recommendations.map((r) => `- ${r}`),
  ];

  // Include raw data for tools that return it meaningfully
  if (response.data && typeof response.data === "object") {
    lines.push("", "## Raw Data", JSON.stringify(response.data, null, 2));
  }

  return lines.join("\n");
}

/**
 * The complete tool registry — single source of truth for all WinPulse tools.
 * Both the MCP server and the HTTP server import from here.
 */
export const toolRegistry: ToolDefinition[] = [
  {
    name: "system_overview",
    description:
      "Get a high-level overview of Windows system health including CPU, RAM, uptime, and OS version with actionable recommendations",
    parameters: {},
    handler: async () => {
      const result = await systemOverview();
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: result.data,
      };
    },
  },
  {
    name: "top_processes",
    description:
      "Show the top processes consuming CPU and memory, with recommendations on what to close",
    parameters: {
      count: z.number().optional().describe("Number of top processes to return (default: 10)"),
    },
    handler: async (params) => {
      const result = await topProcesses({ count: params.count as number | undefined });
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: result.byMemory,
      };
    },
  },
  {
    name: "port_check",
    description:
      "Check which processes are listening on network ports. Can check a specific port or show all listening ports with conflict detection for common dev ports",
    parameters: {
      port: z.number().optional().describe("Specific port number to check (omit to show all listening ports)"),
    },
    handler: async (params) => {
      const result = await portCheck({ port: params.port as number | undefined });
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: result.ports.slice(0, 30),
      };
    },
  },
  {
    name: "services_status",
    description:
      "Check Windows services status. Shows critical services health by default, or filter by running/stopped/disabled",
    parameters: {
      filter: z
        .enum(["running", "stopped", "disabled"])
        .optional()
        .describe("Filter services by state (omit for overview of critical services)"),
    },
    handler: async (params) => {
      const result = await servicesStatus({ filter: params.filter as string | undefined });
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: null, // Large dataset, summary is sufficient
      };
    },
  },
  {
    name: "event_log_errors",
    description:
      "Check Windows Event Viewer for recent errors and warnings with plain-English explanations and fix suggestions",
    parameters: {
      hours: z.number().optional().describe("How many hours back to search (default: 24)"),
      logName: z
        .string()
        .optional()
        .describe("Log name(s) to search, comma-separated (default: 'System,Application')"),
    },
    handler: async (params) => {
      const result = await eventLogErrors({
        hours: params.hours as number | undefined,
        logName: params.logName as string | undefined,
      });
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: null,
      };
    },
  },
  {
    name: "disk_usage",
    description:
      "Analyze disk space usage across all drives with warnings for low space and cleanup suggestions",
    parameters: {},
    handler: async () => {
      const result = await diskUsage();
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: result.volumes,
      };
    },
  },
  {
    name: "startup_programs",
    description:
      "Show programs that run at Windows startup/login with recommendations on what's safe to disable for faster boot",
    parameters: {},
    handler: async () => {
      const result = await startupPrograms();
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: null, // Summary contains all the useful info
      };
    },
  },

  // ===== ADDITIONAL DIAGNOSTICS =====

  {
    name: "network_info",
    description:
      "Show network adapter configuration including IP addresses, DNS servers, gateway, and public IP with connectivity recommendations",
    parameters: {},
    handler: async () => {
      const result = await networkInfo();
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: { adapters: result.adapters, dns: result.dns, gateway: result.gateway, publicIp: result.publicIp },
      };
    },
  },
  {
    name: "gpu_status",
    description:
      "Show GPU information including model, driver version, VRAM, resolution, and utilization with driver update recommendations",
    parameters: {},
    handler: async () => {
      const result = await gpuStatus();
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: result.gpus,
      };
    },
  },
  {
    name: "docker_status",
    description:
      "Check Docker Desktop status: running containers, images, ports in use, and resource consumption. Gracefully handles Docker not being installed.",
    parameters: {},
    handler: async () => {
      const result = await dockerStatus();
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: { installed: result.installed, running: result.running, containerCount: result.containerCount, images: result.images },
      };
    },
  },
  {
    name: "wsl_status",
    description:
      "Check WSL (Windows Subsystem for Linux) status: installed distributions, running state, WSL version, and memory usage recommendations",
    parameters: {},
    handler: async () => {
      const result = await wslStatus();
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: { installed: result.installed, distros: result.distros, defaultDistro: result.defaultDistro, wslVersion: result.wslVersion },
      };
    },
  },
  {
    name: "installed_software",
    description:
      "List installed programs from Windows registry with version info, publisher, and size. Can search by name. Detects bloatware and duplicate versions.",
    parameters: {
      search: z.string().optional().describe("Search filter — match by program name or publisher (omit to list all)"),
      count: z.number().optional().describe("Maximum number of results to return (default: 50)"),
    },
    handler: async (params) => {
      const result = await installedSoftware({
        search: params.search as string | undefined,
        count: params.count as number | undefined,
      });
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: { totalCount: result.totalCount, apps: result.apps.slice(0, 30) },
      };
    },
  },
  {
    name: "windows_updates",
    description:
      "Check Windows Update health: pending updates, recent install history, auto-update status, and patch recency warnings",
    parameters: {},
    handler: async () => {
      const result = await windowsUpdates();
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: { pendingCount: result.pendingCount, lastInstallDate: result.lastInstallDate, autoUpdateEnabled: result.autoUpdateEnabled },
      };
    },
  },
  {
    name: "battery_status",
    description:
      "Check laptop battery health: charge level, charging state, estimated time remaining, battery health percentage, and cycle count. Gracefully reports on desktops.",
    parameters: {},
    handler: async () => {
      const result = await batteryStatus();
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: result.battery,
      };
    },
  },
  {
    name: "scheduled_tasks",
    description:
      "List Windows scheduled tasks (non-system) with run status, last result, and next run time. Detects failed and orphaned tasks.",
    parameters: {
      filter: z.enum(["failed", "running", "disabled", "all"]).optional().describe("Filter tasks by state (default: 'all')"),
      search: z.string().optional().describe("Search by task name or path"),
    },
    handler: async (params) => {
      const result = await scheduledTasks({
        filter: params.filter as "failed" | "running" | "disabled" | "all" | undefined,
        search: params.search as string | undefined,
      });
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: { totalCount: result.totalCount, failedCount: result.failedCount, tasks: result.tasks.slice(0, 20) },
      };
    },
  },
  {
    name: "firewall_status",
    description:
      "Check Windows Firewall configuration: profile states (Domain/Private/Public), default actions, rules count, and recent blocked connections",
    parameters: {},
    handler: async () => {
      const result = await firewallStatus();
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: { profiles: result.profiles, allEnabled: result.allEnabled, rulesCount: result.rulesCount },
      };
    },
  },
  {
    name: "uptime_history",
    description:
      "Show system uptime, boot/shutdown history, unexpected shutdowns, and a stability score. Helps detect crashes, power issues, and excessive uptime.",
    parameters: {
      days: z.number().optional().describe("How many days of history to analyze (default: 30)"),
    },
    handler: async (params) => {
      const result = await uptimeHistory({ days: params.days as number | undefined });
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: {
          currentUptimeDays: result.currentUptimeDays,
          unexpectedShutdowns: result.unexpectedShutdowns,
          totalBoots: result.totalBoots,
          stabilityScore: result.stabilityScore,
          bootEvents: result.bootEvents.slice(0, 20),
        },
      };
    },
  },
  {
    name: "performance_baseline",
    description:
      "Capture a performance snapshot (CPU, RAM, disk, processes) and compare against the previous baseline. Useful for detecting degradation over time. Saves snapshots to ~/.winpulse/baseline.json.",
    parameters: {
      save: z.boolean().optional().describe("Whether to save this snapshot as the new baseline (default: true)"),
    },
    handler: async (params) => {
      const result = await performanceBaseline({ save: params.save as boolean | undefined });
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: {
          snapshot: result.snapshot,
          comparisons: result.comparisons,
          hasPreviousBaseline: result.previousSnapshot !== null,
        },
      };
    },
  },
  {
    name: "bluetooth_devices",
    description:
      "Show paired Bluetooth devices with connection status, category, and battery levels. Detects low battery on wireless headphones, mice, and controllers.",
    parameters: {},
    handler: async () => {
      const result = await bluetoothDevices();
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: { available: result.available, devices: result.devices, connectedCount: result.connectedCount },
      };
    },
  },
  {
    name: "audio_devices",
    description:
      "List audio playback and recording devices with active/inactive status. Helps troubleshoot sound issues.",
    parameters: {},
    handler: async () => {
      const result = await audioDevices();
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: { devices: result.devices, defaultPlayback: result.defaultPlayback, defaultRecording: result.defaultRecording },
      };
    },
  },
  {
    name: "display_info",
    description:
      "Show connected monitors with resolution, refresh rate, scaling, size, and connection type. Detects mixed refresh rates and high scaling issues.",
    parameters: {},
    handler: async () => {
      const result = await displayInfo();
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: { monitors: result.monitors, totalResolution: result.totalResolution },
      };
    },
  },
  {
    name: "environment_variables",
    description:
      "Analyze PATH variable (duplicates, missing dirs, length) and show key environment variables. Can search by name or value.",
    parameters: {
      search: z.string().optional().describe("Search filter for env var name or value (omit to show common dev vars)"),
    },
    handler: async (params) => {
      const result = await environmentVariables({ search: params.search as string | undefined });
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: { pathAnalysis: result.pathAnalysis, keyVars: result.keyVars },
      };
    },
  },
  {
    name: "certificate_store",
    description:
      "Check Windows certificate store for expired or expiring SSL certificates, self-signed certs, and untrusted CAs.",
    parameters: {
      store: z.enum(["my", "root", "ca", "all"]).optional().describe("Certificate store to check (default: 'my' — personal certs)"),
      expiringDays: z.number().optional().describe("Flag certs expiring within N days (default: 30)"),
    },
    handler: async (params) => {
      const result = await certificateStore({
        store: params.store as "my" | "root" | "ca" | "all" | undefined,
        expiringDays: params.expiringDays as number | undefined,
      });
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: { certs: result.certs.slice(0, 20), expiringCount: result.expiringCount, expiredCount: result.expiredCount, selfSignedCount: result.selfSignedCount },
      };
    },
  },
  {
    name: "system_restore_points",
    description:
      "List Windows System Restore points with creation date, type, and description. Detects if System Restore is disabled and recommends creating fresh restore points before changes.",
    parameters: {},
    handler: async () => {
      const result = await systemRestorePoints();
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: { enabled: result.enabled, restorePoints: result.restorePoints, totalCount: result.totalCount },
      };
    },
  },

  // ===== SYSTEM & OS =====

  {
    name: "windows_license",
    description:
      "Check Windows activation status, edition, version, build number, and license type (OEM, Retail, Volume, Digital).",
    parameters: {},
    handler: async () => {
      const result = await windowsLicense();
      return { summary: result.summary, recommendations: result.recommendations, data: { edition: result.edition, version: result.version, build: result.build, activationStatus: result.activationStatus, isActivated: result.isActivated, licenseType: result.licenseType } };
    },
  },
  {
    name: "virtual_memory",
    description:
      "Analyze virtual memory: page file configuration, commit charge vs physical RAM, swap usage. Detects when the system is running out of virtual memory.",
    parameters: {},
    handler: async () => {
      const result = await virtualMemory();
      return { summary: result.summary, recommendations: result.recommendations, data: { physicalTotalGB: result.physicalTotalGB, physicalUsedGB: result.physicalUsedGB, commitTotalGB: result.commitTotalGB, commitUsedGB: result.commitUsedGB, pageFiles: result.pageFiles, isAutoManaged: result.isAutoManaged } };
    },
  },
  {
    name: "time_sync",
    description:
      "Check Windows time synchronization: NTP server, last sync time, clock skew, and W32Time service status. Clock drift causes auth and SSL errors.",
    parameters: {},
    handler: async () => {
      const result = await timeSync();
      return { summary: result.summary, recommendations: result.recommendations, data: { currentTime: result.currentTime, timeZone: result.timeZone, ntpServer: result.ntpServer, lastSync: result.lastSync, clockSkewMs: result.clockSkewMs, serviceRunning: result.serviceRunning } };
    },
  },
  {
    name: "system_errors",
    description:
      "Get recent critical and error events from System and Application logs, categorized by type (disk, driver, network, security, app crash, service failure).",
    parameters: {
      hours: z.number().optional().describe("Hours of history to search (default: 24)"),
    },
    handler: async (params) => {
      const result = await systemErrors({ hours: params.hours as number | undefined });
      return { summary: result.summary, recommendations: result.recommendations, data: { errors: result.errors.slice(0, 20), totalCount: result.totalCount, byCategory: result.byCategory } };
    },
  },

  // ===== HARDWARE =====

  {
    name: "thermal_status",
    description:
      "Read CPU/system temperatures from WMI thermal sensors. Detects overheating, throttling risk, and cooling issues. May require admin privileges.",
    parameters: {},
    handler: async () => {
      const result = await thermalStatus();
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: { readings: result.readings, available: result.available },
      };
    },
  },
  {
    name: "ram_details",
    description:
      "Show RAM module details: capacity, speed, type (DDR4/DDR5), slots used vs available, manufacturer, and upgrade potential.",
    parameters: {},
    handler: async () => {
      const result = await ramDetails();
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: { modules: result.modules, totalGB: result.totalGB, usedSlots: result.usedSlots, totalSlots: result.totalSlots, maxCapacityGB: result.maxCapacityGB, upgradeable: result.upgradeable },
      };
    },
  },
  {
    name: "bios_info",
    description:
      "Show BIOS/UEFI firmware details: version, age, Secure Boot status, UEFI vs Legacy mode, and TPM version/readiness.",
    parameters: {},
    handler: async () => {
      const result = await biosInfo();
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: result.bios,
      };
    },
  },

  // ===== STORAGE & CLEANUP =====

  {
    name: "large_files",
    description:
      "Find the largest files on a drive or in a directory. Helps identify what's consuming disk space — ISOs, logs, downloads, backups, etc.",
    parameters: {
      path: z.string().optional().describe("Directory to scan (default: user profile)"),
      minSizeMB: z.number().optional().describe("Minimum file size in MB to include (default: 100)"),
      count: z.number().optional().describe("Maximum number of results (default: 20)"),
    },
    handler: async (params) => {
      const result = await largeFiles({
        path: params.path as string | undefined,
        minSizeMB: params.minSizeMB as number | undefined,
        count: params.count as number | undefined,
      });
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: { files: result.files, totalSizeGB: result.totalSizeGB },
      };
    },
  },
  {
    name: "duplicate_files",
    description:
      "Find duplicate files by content hash. Scans user profile by default for files over 10MB that have identical copies, wasting disk space.",
    parameters: {
      path: z.string().optional().describe("Directory to scan for duplicates (default: user profile)"),
      minSizeMB: z.number().optional().describe("Minimum file size in MB to check (default: 10)"),
    },
    handler: async (params) => {
      const result = await duplicateFiles({
        path: params.path as string | undefined,
        minSizeMB: params.minSizeMB as number | undefined,
      });
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: { groups: result.groups, totalDuplicates: result.totalDuplicates, wastedGB: result.wastedGB },
      };
    },
  },

  // ===== MAINTENANCE =====

  {
    name: "windows_features",
    description:
      "List optional Windows features (Hyper-V, WSL, IIS, Sandbox, .NET Framework, etc.) with enabled/disabled status. Helps configure development environments.",
    parameters: {},
    handler: async () => {
      const result = await windowsFeatures();
      return { summary: result.summary, recommendations: result.recommendations, data: { features: result.features, enabledCount: result.enabledCount } };
    },
  },
  {
    name: "startup_impact",
    description:
      "List startup programs with estimated boot impact (High/Medium/Low) and enabled/disabled status. Identifies what's slowing your login.",
    parameters: {},
    handler: async () => {
      const result = await startupImpact();
      return { summary: result.summary, recommendations: result.recommendations, data: { items: result.items, highImpactCount: result.highImpactCount, totalEnabled: result.totalEnabled } };
    },
  },
  {
    name: "driver_issues",
    description:
      "Detect devices with missing, failed, or very outdated drivers. Reports PnP device problems and drivers older than 5 years.",
    parameters: {},
    handler: async () => {
      const result = await driverIssues();
      return { summary: result.summary, recommendations: result.recommendations, data: { issues: result.issues, totalDevices: result.totalDevices, problemCount: result.problemCount } };
    },
  },
  {
    name: "windows_search",
    description:
      "Check Windows Search indexer status: service state, items indexed, index size, and crawl status. Helps troubleshoot slow search.",
    parameters: {},
    handler: async () => {
      const result = await windowsSearch();
      return { summary: result.summary, recommendations: result.recommendations, data: { serviceRunning: result.serviceRunning, indexStatus: result.indexStatus, itemsIndexed: result.itemsIndexed, indexSizeMB: result.indexSizeMB } };
    },
  },

  // ===== NETWORKING (ADVANCED) =====

  {
    name: "wifi_networks",
    description:
      "Show visible WiFi networks with signal strength, security type, and band. Lists saved profiles and detects weak signal or open networks.",
    parameters: {},
    handler: async () => {
      const result = await wifiNetworks();
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: { connected: result.connected, currentNetwork: result.currentNetwork, visible: result.visible, savedProfiles: result.savedProfiles },
      };
    },
  },
  {
    name: "hosts_file",
    description:
      "Read and analyze the Windows hosts file. Detects suspicious redirects, blocked legitimate services, and oversized hosts files.",
    parameters: {},
    handler: async () => {
      const result = await hostsFile();
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: { entries: result.entries.slice(0, 30), activeCount: result.activeCount, suspiciousCount: result.suspiciousCount },
      };
    },
  },
  {
    name: "active_connections",
    description:
      "Show active TCP network connections grouped by process (like netstat). Detects processes with many connections and unusual remote ports.",
    parameters: {
      state: z.enum(["established", "listening", "time_wait", "all"]).optional().describe("Filter by connection state (default: 'established')"),
    },
    handler: async (params) => {
      const result = await activeConnections({
        state: params.state as "established" | "listening" | "time_wait" | "all" | undefined,
      });
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: { connections: result.connections.slice(0, 30), totalCount: result.totalCount, byProcess: result.byProcess },
      };
    },
  },
  {
    name: "vpn_status",
    description:
      "Check VPN connection status: Windows built-in VPNs, third-party VPN adapters (OpenVPN, WireGuard, Cisco, etc.), and RAS connections.",
    parameters: {},
    handler: async () => {
      const result = await vpnStatus();
      return { summary: result.summary, recommendations: result.recommendations, data: { connections: result.connections, connectedCount: result.connectedCount } };
    },
  },
  {
    name: "proxy_settings",
    description:
      "Show system proxy configuration: Internet Options proxy, WPAD auto-detect, PAC file, and HTTP_PROXY/HTTPS_PROXY environment variables.",
    parameters: {},
    handler: async () => {
      const result = await proxySettings();
      return { summary: result.summary, recommendations: result.recommendations, data: { systemProxy: result.systemProxy, envProxy: result.envProxy } };
    },
  },
  {
    name: "network_speed",
    description:
      "Show network adapter link speeds, total bytes transferred, and detect slow connections. Helps identify bottlenecks (bad cables, slow WiFi).",
    parameters: {},
    handler: async () => {
      const result = await networkSpeed();
      return { summary: result.summary, recommendations: result.recommendations, data: { adapters: result.adapters, maxLinkSpeed: result.maxLinkSpeed } };
    },
  },

  // ===== PERFORMANCE & TROUBLESHOOTING =====

  {
    name: "memory_leaks",
    description:
      "Detect potential memory leaks: processes with growing private bytes, excessive handles, or abnormal virtual memory usage. Helps find apps that need restarting.",
    parameters: {},
    handler: async () => {
      const result = await memoryLeaks();
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: { processes: result.processes.slice(0, 15), suspectedCount: result.suspectedCount, totalMemoryUsedGB: result.totalMemoryUsedGB },
      };
    },
  },
  {
    name: "crash_dumps",
    description:
      "Scan for BSOD minidumps, full memory dumps, and application crash dumps. Reports crash frequency, faulting modules, and disk space used by dumps.",
    parameters: {},
    handler: async () => {
      const result = await crashDumps();
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: { dumps: result.dumps, totalCount: result.totalCount, totalSizeMB: result.totalSizeMB, recentCrashes: result.recentCrashes },
      };
    },
  },
  {
    name: "pending_reboots",
    description:
      "Check if Windows requires a reboot. Inspects Windows Update, Component Based Servicing, pending file renames, SCCM, computer rename, and domain join flags.",
    parameters: {},
    handler: async () => {
      const result = await pendingReboots();
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: { rebootRequired: result.rebootRequired, flags: result.flags, flagCount: result.flagCount },
      };
    },
  },
  {
    name: "slow_boot_analysis",
    description:
      "Analyze Windows boot performance: total boot time, boot phases, and individual slow items (apps, services, drivers) that delay startup.",
    parameters: {},
    handler: async () => {
      const result = await slowBootAnalysis();
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: { totalBootSeconds: result.totalBootSeconds, phases: result.phases, slowItems: result.slowItems },
      };
    },
  },

  // ===== SECURITY =====

  {
    name: "open_shares",
    description:
      "List SMB network shares on this machine with permissions and connected users. Detects shares with overly permissive access (Everyone).",
    parameters: {},
    handler: async () => {
      const result = await openShares();
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: { shares: result.shares, totalCount: result.totalCount, nonDefaultCount: result.nonDefaultCount },
      };
    },
  },
  {
    name: "user_accounts",
    description:
      "List local user accounts with admin status, last logon, password age, and expiration policy. Detects excessive admin privileges and stale accounts.",
    parameters: {},
    handler: async () => {
      const result = await userAccounts();
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: { accounts: result.accounts, adminCount: result.adminCount, disabledCount: result.disabledCount },
      };
    },
  },
  {
    name: "defender_status",
    description:
      "Check Windows Defender antivirus status: real-time protection, definition age, engine version, last scan, and recent threat detections.",
    parameters: {},
    handler: async () => {
      const result = await defenderStatus();
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: { active: result.active, defender: result.defender, recentThreats: result.recentThreats },
      };
    },
  },
  {
    name: "bitlocker_status",
    description:
      "Check BitLocker drive encryption status: encrypted/decrypted per volume, protection state, encryption method, and key protector types.",
    parameters: {},
    handler: async () => {
      const result = await bitlockerStatus();
      return { summary: result.summary, recommendations: result.recommendations, data: { volumes: result.volumes, allEncrypted: result.allEncrypted } };
    },
  },
  {
    name: "exploit_protection",
    description:
      "Check Windows exploit mitigations: DEP, ASLR, SEHOP, CFG, Heap Integrity, Credential Guard, and HVCI (Memory Integrity) status.",
    parameters: {},
    handler: async () => {
      const result = await exploitProtection();
      return { summary: result.summary, recommendations: result.recommendations, data: { systemMitigations: result.systemMitigations, enabledCount: result.enabledCount } };
    },
  },
  {
    name: "privacy_settings",
    description:
      "Audit Windows privacy settings: telemetry level, advertising ID, location, camera/mic access, activity history, and cloud clipboard sync.",
    parameters: {},
    handler: async () => {
      const result = await privacySettings();
      return { summary: result.summary, recommendations: result.recommendations, data: { settings: result.settings, highConcernCount: result.highConcernCount } };
    },
  },

  // ===== DEVELOPER TOOLS =====

  {
    name: "git_repos",
    description:
      "Scan for local git repositories and report their status: uncommitted changes, unpushed commits, branches behind upstream, stale stashes. Scans common dev directories by default.",
    parameters: {
      scanPath: z.string().optional().describe("Custom directory to scan for git repos (default: ~/source, ~/repos, ~/projects, ~/dev)"),
      maxDepth: z.number().optional().describe("Maximum directory depth to search (default: 3)"),
    },
    handler: async (params) => {
      const result = await gitRepos({
        scanPath: params.scanPath as string | undefined,
        maxDepth: params.maxDepth as number | undefined,
      });
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: { repos: result.repos.slice(0, 20), totalFound: result.totalFound, dirtyCount: result.dirtyCount, unpushedCount: result.unpushedCount },
      };
    },
  },
  {
    name: "dev_environments",
    description:
      "Detect installed development SDKs and runtimes: Node.js, Python, .NET, Java, Go, Rust, Git, Docker, PowerShell. Reports versions and paths.",
    parameters: {},
    handler: async () => {
      const result = await devEnvironments();
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: { sdks: result.sdks, installedCount: result.installedCount },
      };
    },
  },
  {
    name: "npm_global_packages",
    description:
      "List globally installed npm packages with version info. Detects deprecated packages, outdated versions, and duplicate package managers.",
    parameters: {},
    handler: async () => {
      const result = await npmGlobalPackages();
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: { packages: result.packages, totalCount: result.totalCount },
      };
    },
  },
  {
    name: "vscode_extensions",
    description:
      "List installed VS Code extensions. Detects resource-heavy, deprecated, and conflicting extensions. Recommends cleanup for better performance.",
    parameters: {},
    handler: async () => {
      const result = await vscodeExtensions();
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: { extensions: result.extensions.slice(0, 30), totalCount: result.totalCount },
      };
    },
  },
  {
    name: "ssh_keys",
    description:
      "List SSH keys in ~/.ssh with type, age, passphrase status, and fingerprint. Checks ssh-agent status and config file presence.",
    parameters: {},
    handler: async () => {
      const result = await sshKeys();
      return { summary: result.summary, recommendations: result.recommendations, data: { keys: result.keys, configExists: result.configExists, agentRunning: result.agentRunning } };
    },
  },
  {
    name: "wsl_disk_usage",
    description:
      "Show WSL virtual hard disk (VHD) sizes on the Windows filesystem. VHDs grow but don't auto-shrink — this helps find wasted space.",
    parameters: {},
    handler: async () => {
      const result = await wslDiskUsage();
      return { summary: result.summary, recommendations: result.recommendations, data: { installed: result.installed, disks: result.disks, totalVhdGB: result.totalVhdGB } };
    },
  },
  {
    name: "localhost_servers",
    description:
      "Scan common development ports (3000-65535) for listening services. Shows what dev servers, databases, and tools are currently running locally.",
    parameters: {},
    handler: async () => {
      const result = await localhostServers();
      return { summary: result.summary, recommendations: result.recommendations, data: { servers: result.servers, totalCount: result.totalCount } };
    },
  },
  {
    name: "dotnet_sdks",
    description:
      "List all installed .NET SDK and runtime versions. Detects global.json pin mismatches and end-of-life versions.",
    parameters: {},
    handler: async () => {
      const result = await dotnetSdks();
      return { summary: result.summary, recommendations: result.recommendations, data: { sdks: result.sdks, runtimes: result.runtimes, globalJsonVersion: result.globalJsonVersion } };
    },
  },

  // ===== WORKFLOW & PRODUCTIVITY =====

  {
    name: "clipboard_history",
    description:
      "Show current clipboard content and recent clipboard history entries (if enabled). Reports clipboard history enabled/disabled status.",
    parameters: {},
    handler: async () => {
      const result = await clipboardHistory();
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: { enabled: result.enabled, currentContent: result.currentContent, entries: result.entries },
      };
    },
  },
  {
    name: "recent_files",
    description:
      "Show recently accessed files from Windows Quick Access / Recent Items. Can filter by extension. Useful for finding files you worked on recently.",
    parameters: {
      count: z.number().optional().describe("Number of recent files to show (default: 20)"),
      extension: z.string().optional().describe("Filter by file extension (e.g. '.pdf', '.docx')"),
    },
    handler: async (params) => {
      const result = await recentFiles({
        count: params.count as number | undefined,
        extension: params.extension as string | undefined,
      });
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: { files: result.files, totalCount: result.totalCount },
      };
    },
  },
  {
    name: "power_plan",
    description:
      "Show active Windows power plan and detect CPU throttling. Identifies if performance is being limited by Power Saver mode or max processor state settings.",
    parameters: {},
    handler: async () => {
      const result = await powerPlan();
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: { activePlan: result.activePlan, plans: result.plans, isThrottled: result.isThrottled, batteryMode: result.batteryMode },
      };
    },
  },

  // ===== INTEGRATIONS =====

  {
    name: "ollama_models",
    description:
      "List locally installed Ollama models with size, quantization info, and family. Detects if Ollama is installed and running. Useful for LLM inventory management.",
    parameters: {},
    handler: async () => {
      const result = await ollamaModels();
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: { installed: result.installed, running: result.running, models: result.models, totalSizeGB: result.totalSizeGB },
      };
    },
  },
  {
    name: "system_report",
    description:
      "Generate a comprehensive system health report as a Markdown file. Runs all diagnostic tools and exports results to ~/.winpulse/. Useful for sharing with team or attaching to support tickets.",
    parameters: {
      outputPath: z.string().optional().describe("Custom output file path (default: ~/.winpulse/winpulse-report-<timestamp>.md)"),
    },
    handler: async (params) => {
      const result = await systemReport({
        outputPath: params.outputPath as string | undefined,
      });
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: { filePath: result.filePath, toolsRun: result.toolsRun, toolsFailed: result.toolsFailed },
      };
    },
  },

  // ===== ADDITIONAL DIAGNOSTICS =====

  {
    name: "font_list",
    description:
      "List installed system fonts with family, style (Regular/Bold/Italic), and file info. Searchable. Flags oversized font libraries that slow apps.",
    parameters: {
      search: z.string().optional().describe("Search fonts by name (e.g. 'mono', 'comic', 'arial')"),
    },
    handler: async (params) => {
      const result = await fontList({ search: params.search as string | undefined });
      return { summary: result.summary, recommendations: result.recommendations, data: { fonts: result.fonts, totalCount: result.totalCount, families: result.families } };
    },
  },
  {
    name: "usb_devices",
    description:
      "List connected USB devices: peripherals, hubs, and ejectable drives. Shows device class and manufacturer.",
    parameters: {},
    handler: async () => {
      const result = await usbDevices();
      return { summary: result.summary, recommendations: result.recommendations, data: { devices: result.devices, connectedCount: result.connectedCount, ejectableCount: result.ejectableCount } };
    },
  },
  {
    name: "disk_health",
    description:
      "Check physical drive health via S.M.A.R.T./StorageReliability: health status, temperature, power-on hours, SSD wear level. The #1 predictor of drive failure.",
    parameters: {},
    handler: async () => {
      const result = await diskHealth();
      return { summary: result.summary, recommendations: result.recommendations, data: { disks: result.disks, allHealthy: result.allHealthy } };
    },
  },
  {
    name: "task_manager_summary",
    description:
      "Quick all-in-one snapshot like Task Manager's Performance tab: CPU%, RAM, Disk I/O, Network throughput, and GPU utilization in a single call.",
    parameters: {},
    handler: async () => {
      const result = await taskManagerSummary();
      return { summary: result.summary, recommendations: result.recommendations, data: { cpu: result.cpu, memory: result.memory, disk: result.disk, network: result.network, gpu: result.gpu } };
    },
  },
  {
    name: "screen_recording",
    description:
      "Detect if screen recording, streaming, or screen sharing software is currently active. Privacy awareness tool.",
    parameters: {},
    handler: async () => {
      const result = await screenRecording();
      return { summary: result.summary, recommendations: result.recommendations, data: { detected: result.detected, processes: result.processes } };
    },
  },

  // ===== AUTOMATION & SCRIPTING =====

  {
    name: "powershell_profile",
    description:
      "Analyze PowerShell profile files: load time impact, imported modules, line count, custom aliases. Identifies slow-loading profiles.",
    parameters: {},
    handler: async () => {
      const result = await powershellProfile();
      return { summary: result.summary, recommendations: result.recommendations, data: { profiles: result.profiles, totalLoadTimeMs: result.totalLoadTimeMs } };
    },
  },
  {
    name: "startup_services",
    description:
      "List Windows services set to auto-start with boot impact grouping. Detects failed auto-start services and identifies optional services that can be disabled.",
    parameters: {},
    handler: async () => {
      const result = await startupServices();
      return { summary: result.summary, recommendations: result.recommendations, data: { services: result.services.slice(0, 30), autoCount: result.autoCount, delayedCount: result.delayedCount, failedCount: result.failedCount } };
    },
  },

  // ===== ACTION TOOLS (require --allow-actions) =====

  {
    name: "kill_process",
    description:
      "Kill a running process by PID or name. WARNING: This is a write action — the process will be terminated immediately. Requires --allow-actions flag.",
    category: "action",
    parameters: {
      pid: z.number().optional().describe("Process ID to kill (preferred — unambiguous)"),
      name: z.string().optional().describe("Process name to kill (e.g. 'chrome', 'node'). If multiple match, only the first is killed."),
      force: z.boolean().optional().describe("Force kill (like taskkill /F). Use if normal kill fails. Default: false"),
    },
    handler: async (params) => {
      const result = await killProcess({
        pid: params.pid as number | undefined,
        name: params.name as string | undefined,
        force: params.force as boolean | undefined,
      });
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: { killed: result.killed, processName: result.processName, pid: result.pid, memoryFreedMB: result.memoryFreedMB },
      };
    },
  },
  {
    name: "restart_service",
    description:
      "Restart, start, or stop a Windows service by name. WARNING: This is a write action — the service state will change. May require Administrator privileges. Requires --allow-actions flag.",
    category: "action",
    parameters: {
      name: z.string().describe("Service name or display name (e.g. 'wuauserv', 'Windows Update', 'Spooler')"),
      action: z.enum(["restart", "start", "stop"]).optional().describe("Action to perform (default: 'restart')"),
    },
    handler: async (params) => {
      const result = await restartService({
        name: params.name as string,
        action: params.action as "restart" | "start" | "stop" | undefined,
      });
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: { serviceName: result.serviceName, displayName: result.displayName, previousStatus: result.previousStatus, currentStatus: result.currentStatus },
      };
    },
  },
  {
    name: "free_port",
    description:
      "Free a network port by killing whatever process is listening on it. WARNING: This is a write action — the process holding the port will be terminated. Requires --allow-actions flag.",
    category: "action",
    parameters: {
      port: z.number().describe("Port number to free (1–65535)"),
      force: z.boolean().optional().describe("Force kill the process. Default: false"),
    },
    handler: async (params) => {
      const result = await freePort({
        port: params.port as number,
        force: params.force as boolean | undefined,
      });
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: { port: result.port, processName: result.processName, pid: result.pid, killed: result.killed },
      };
    },
  },
  {
    name: "clear_temp_files",
    description:
      "Delete temporary files from Windows temp directories to free disk space. WARNING: This is a write action — files will be permanently deleted. Requires --allow-actions flag.",
    category: "action",
    parameters: {
      includeUserTemp: z.boolean().optional().describe("Clean user temp folder (%TEMP%). Default: true"),
      includeSystemTemp: z.boolean().optional().describe("Clean system temp folder (C:\\Windows\\Temp). Default: true"),
      includeWindowsTemp: z.boolean().optional().describe("Clean Windows Prefetch folder (more aggressive). Default: false"),
      olderThanDays: z.number().optional().describe("Only delete files older than N days. Default: 1"),
    },
    handler: async (params) => {
      const result = await clearTempFiles({
        includeUserTemp: params.includeUserTemp as boolean | undefined,
        includeSystemTemp: params.includeSystemTemp as boolean | undefined,
        includeWindowsTemp: params.includeWindowsTemp as boolean | undefined,
        olderThanDays: params.olderThanDays as number | undefined,
      });
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: { totalFreedMB: result.totalFreedMB, filesDeleted: result.filesDeleted, errors: result.errors, locations: result.locations },
      };
    },
  },
  {
    name: "toast_notify",
    description:
      "Send a native Windows toast notification (balloon tip). Useful for alerts, reminders, or signaling when a long operation completes. WARNING: This is a write action. Requires --allow-actions flag.",
    category: "action",
    parameters: {
      title: z.string().describe("Notification title"),
      message: z.string().describe("Notification body text"),
      icon: z.enum(["info", "warning", "error"]).optional().describe("Notification icon type (default: 'info')"),
    },
    handler: async (params) => {
      const result = await toastNotify({
        title: params.title as string,
        message: params.message as string,
        icon: params.icon as "info" | "warning" | "error" | undefined,
      });
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: { sent: result.sent, title: result.title, message: result.message },
      };
    },
  },
  {
    name: "flush_dns",
    description:
      "Flush the Windows DNS resolver cache. Common troubleshooting step when websites aren't resolving correctly. WARNING: Write action. Requires --allow-actions flag.",
    category: "action",
    parameters: {},
    handler: async () => {
      const result = await flushDns();
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: { flushed: result.flushed, entriesBefore: result.entriesBefore },
      };
    },
  },
  {
    name: "empty_recycle_bin",
    description:
      "Empty the Windows Recycle Bin to permanently delete all items and free disk space. WARNING: Write action — files cannot be recovered. Requires --allow-actions flag.",
    category: "action",
    parameters: {},
    handler: async () => {
      const result = await emptyRecycleBin();
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: { emptied: result.emptied, itemCount: result.itemCount, sizeMB: result.sizeMB },
      };
    },
  },
  {
    name: "toggle_dark_mode",
    description:
      "Switch Windows between dark and light mode (both apps and system theme). WARNING: Write action — changes system appearance. Requires --allow-actions flag.",
    category: "action",
    parameters: {
      mode: z.enum(["dark", "light", "toggle"]).optional().describe("Target mode: 'dark', 'light', or 'toggle' to switch (default: 'toggle')"),
    },
    handler: async (params) => {
      const result = await toggleDarkMode({
        mode: params.mode as "dark" | "light" | "toggle" | undefined,
      });
      return {
        summary: result.summary,
        recommendations: result.recommendations,
        data: { newMode: result.newMode, previousMode: result.previousMode },
      };
    },
  },
  {
    name: "restart_computer",
    description:
      "Schedule a system restart with a configurable delay (default 60s). Can also cancel a pending restart. WARNING: Write action. Requires --allow-actions flag.",
    category: "action",
    parameters: {
      delay: z.number().optional().describe("Delay in seconds before restart (default: 60, max: 86400)"),
      reason: z.string().optional().describe("Reason for restart (shown in shutdown notification)"),
      cancel: z.boolean().optional().describe("Set to true to cancel a previously scheduled restart"),
    },
    handler: async (params) => {
      const result = await restartComputer({
        delay: params.delay as number | undefined,
        reason: params.reason as string | undefined,
        cancel: params.cancel as boolean | undefined,
      });
      return { summary: result.summary, recommendations: result.recommendations, data: { scheduled: result.scheduled, delaySeconds: result.delaySeconds } };
    },
  },
  {
    name: "disable_startup_item",
    description:
      "Disable (or re-enable) a startup program by name. Equivalent to toggling in Task Manager > Startup. WARNING: Write action. Requires --allow-actions flag.",
    category: "action",
    parameters: {
      name: z.string().describe("Exact name of the startup item (from startup_impact tool)"),
      enable: z.boolean().optional().describe("Set to true to re-enable a previously disabled item (default: false = disable)"),
    },
    handler: async (params) => {
      const result = await disableStartupItem({
        name: params.name as string,
        enable: params.enable as boolean | undefined,
      });
      return { summary: result.summary, recommendations: result.recommendations, data: { success: result.success, itemName: result.itemName, action: result.action } };
    },
  },
  {
    name: "create_restore_point",
    description:
      "Create a Windows System Restore point. Run before making significant system changes. Requires Administrator. WARNING: Write action. Requires --allow-actions flag.",
    category: "action",
    parameters: {
      description: z.string().optional().describe("Description for the restore point (default: 'WinPulse - Manual restore point')"),
    },
    handler: async (params) => {
      const result = await createRestorePoint({
        description: params.description as string | undefined,
      });
      return { summary: result.summary, recommendations: result.recommendations, data: { created: result.created, description: result.description } };
    },
  },
  {
    name: "set_power_plan",
    description:
      "Switch the active Windows power plan. Affects CPU performance, screen timeout, and sleep settings. WARNING: Write action. Requires --allow-actions flag.",
    category: "action",
    parameters: {
      plan: z.enum(["balanced", "high_performance", "power_saver", "ultimate"]).describe("Power plan to activate"),
    },
    handler: async (params) => {
      const result = await setPowerPlan({
        plan: params.plan as "balanced" | "high_performance" | "power_saver" | "ultimate",
      });
      return { summary: result.summary, recommendations: result.recommendations, data: { success: result.success, previousPlan: result.previousPlan, newPlan: result.newPlan } };
    },
  },
];

/** Whether action tools (write operations) are enabled via --allow-actions flag */
let actionsEnabled = false;

/**
 * Enable action tools. Called when --allow-actions flag is present.
 */
export function enableActions(): void {
  actionsEnabled = true;
}

/**
 * Check if actions are currently enabled.
 */
export function areActionsEnabled(): boolean {
  return actionsEnabled;
}

/**
 * Get the list of tools that are currently active (respects --allow-actions gate).
 * Diagnostic tools are always available. Action tools require --allow-actions.
 */
export function getActiveTools(): ToolDefinition[] {
  if (actionsEnabled) return toolRegistry;
  return toolRegistry.filter((t) => t.category !== "action");
}

/**
 * Get a tool definition by name (only if it's currently active).
 */
export function getToolByName(name: string): ToolDefinition | undefined {
  return getActiveTools().find((t) => t.name === name);
}

/**
 * Get all active tool definitions formatted as OpenAI function-calling tool objects.
 */
export function getToolsAsOpenAIFormat(): object[] {
  return getActiveTools().map((tool) => {
    // Use Zod's built-in JSON schema generation via description metadata
    const properties: Record<string, object> = {};

    for (const [key, schema] of Object.entries(tool.parameters)) {
      // Extract type info from the schema by testing instances
      const description = schema.description || "";
      let type = "string";
      let enumValues: string[] | undefined;

      // Unwrap optional to get inner type
      const testResult = schema.safeParse(undefined);
      const isOptional = testResult.success;

      // Try parsing numbers and strings to determine type
      const numTest = schema.safeParse(1);
      const strTest = schema.safeParse("test");
      const boolTest = schema.safeParse(true);

      if (numTest.success && !strTest.success) {
        type = "number";
      } else if (boolTest.success && !strTest.success) {
        type = "boolean";
      } else {
        type = "string";
        // Check for enum by testing known values
        // Enums will reject values not in their set
        const invalidTest = schema.safeParse("__DEFINITELY_NOT_A_VALID_ENUM_VALUE_12345__");
        if (strTest.success && !invalidTest.success) {
          // It's an enum — we can't easily extract values from Zod v4
          // but for our known schemas we can hardcode
          if (key === "filter") {
            enumValues = ["running", "stopped", "disabled"];
          }
        }
      }

      const prop: Record<string, unknown> = { type, description };
      if (enumValues) prop.enum = enumValues;
      properties[key] = prop;
    }

    return {
      type: "function",
      function: {
        name: tool.name,
        description: tool.description,
        parameters: {
          type: "object",
          properties,
          required: [] as string[],
        },
      },
    };
  });
}
