#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { systemOverview } from "./tools/system-overview.js";
import { topProcesses } from "./tools/top-processes.js";
import { portCheck } from "./tools/port-check.js";
import { servicesStatus } from "./tools/services-status.js";
import { eventLogErrors } from "./tools/event-log-errors.js";
import { diskUsage } from "./tools/disk-usage.js";
import { startupPrograms } from "./tools/startup-programs.js";

const args = process.argv.slice(2);
const serveMode = args.includes("--serve");

if (serveMode) {
  // HTTP server mode for local LLMs — will be implemented in Task 11
  console.error("[winpulse-mcp] HTTP server mode not yet implemented. Use stdio mode for now.");
  process.exit(1);
}

// MCP stdio mode
const server = new McpServer({
  name: "winpulse-mcp",
  version: "0.1.0",
});

// System Overview tool
server.tool(
  "system_overview",
  "Get a high-level overview of Windows system health including CPU, RAM, uptime, and OS version with actionable recommendations",
  {},
  async () => {
    try {
      const result = await systemOverview();
      const output = [
        "## System Overview",
        "",
        result.summary,
        "",
        "## Recommendations",
        ...result.recommendations.map((r) => `- ${r}`),
        "",
        "## Raw Data",
        JSON.stringify(result.data, null, 2),
      ].join("\n");

      return { content: [{ type: "text", text: output }] };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { content: [{ type: "text", text: `Error: ${message}` }], isError: true };
    }
  }
);

// Top Processes tool
server.tool(
  "top_processes",
  "Show the top processes consuming CPU and memory, with recommendations on what to close",
  {
    count: z.number().optional().describe("Number of top processes to return (default: 10)"),
  },
  async (params) => {
    try {
      const result = await topProcesses({ count: params.count });
      const output = [
        "## Top Processes",
        "",
        result.summary,
        "",
        "## Recommendations",
        ...result.recommendations.map((r) => `- ${r}`),
        "",
        "## Raw Data (by memory)",
        JSON.stringify(result.byMemory, null, 2),
      ].join("\n");

      return { content: [{ type: "text", text: output }] };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { content: [{ type: "text", text: `Error: ${message}` }], isError: true };
    }
  }
);

// Port Check tool
server.tool(
  "port_check",
  "Check which processes are listening on network ports. Can check a specific port or show all listening ports with conflict detection for common dev ports",
  {
    port: z.number().optional().describe("Specific port number to check (omit to show all listening ports)"),
  },
  async (params) => {
    try {
      const result = await portCheck({ port: params.port });
      const output = [
        "## Port Check",
        "",
        result.summary,
        "",
        "## Recommendations",
        ...result.recommendations.map((r) => `- ${r}`),
        "",
        "## Raw Data",
        JSON.stringify(result.ports.slice(0, 30), null, 2),
      ].join("\n");

      return { content: [{ type: "text", text: output }] };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { content: [{ type: "text", text: `Error: ${message}` }], isError: true };
    }
  }
);

// Services Status tool
server.tool(
  "services_status",
  "Check Windows services status. Shows critical services health by default, or filter by running/stopped/disabled",
  {
    filter: z.enum(["running", "stopped", "disabled"]).optional().describe("Filter services by state (omit for overview of critical services)"),
  },
  async (params) => {
    try {
      const result = await servicesStatus({ filter: params.filter });
      const output = [
        "## Services Status",
        "",
        result.summary,
        "",
        "## Recommendations",
        ...result.recommendations.map((r) => `- ${r}`),
      ].join("\n");

      return { content: [{ type: "text", text: output }] };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { content: [{ type: "text", text: `Error: ${message}` }], isError: true };
    }
  }
);

// Event Log Errors tool
server.tool(
  "event_log_errors",
  "Check Windows Event Viewer for recent errors and warnings with plain-English explanations and fix suggestions",
  {
    hours: z.number().optional().describe("How many hours back to search (default: 24)"),
    logName: z.string().optional().describe("Log name(s) to search, comma-separated (default: 'System,Application')"),
  },
  async (params) => {
    try {
      const result = await eventLogErrors({ hours: params.hours, logName: params.logName });
      const output = [
        "## Event Log Errors",
        "",
        result.summary,
        "",
        "## Recommendations",
        ...result.recommendations.map((r) => `- ${r}`),
      ].join("\n");

      return { content: [{ type: "text", text: output }] };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { content: [{ type: "text", text: `Error: ${message}` }], isError: true };
    }
  }
);

// Disk Usage tool
server.tool(
  "disk_usage",
  "Analyze disk space usage across all drives with warnings for low space and cleanup suggestions",
  {},
  async () => {
    try {
      const result = await diskUsage();
      const output = [
        "## Disk Usage",
        "",
        result.summary,
        "",
        "## Recommendations",
        ...result.recommendations.map((r) => `- ${r}`),
      ].join("\n");

      return { content: [{ type: "text", text: output }] };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { content: [{ type: "text", text: `Error: ${message}` }], isError: true };
    }
  }
);

// Startup Programs tool
server.tool(
  "startup_programs",
  "Show programs that run at Windows startup/login with recommendations on what's safe to disable for faster boot",
  {},
  async () => {
    try {
      const result = await startupPrograms();
      const output = [
        "## Startup Programs",
        "",
        result.summary,
        "",
        "## Recommendations",
        ...result.recommendations.map((r) => `- ${r}`),
      ].join("\n");

      return { content: [{ type: "text", text: output }] };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { content: [{ type: "text", text: `Error: ${message}` }], isError: true };
    }
  }
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("[winpulse-mcp] Server started on stdio transport");
}

main().catch((error) => {
  console.error("[winpulse-mcp] Fatal error:", error);
  process.exit(1);
});
