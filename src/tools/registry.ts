import { z } from "zod";
import { systemOverview } from "./system-overview.js";
import { topProcesses } from "./top-processes.js";
import { portCheck } from "./port-check.js";
import { servicesStatus } from "./services-status.js";
import { eventLogErrors } from "./event-log-errors.js";
import { diskUsage } from "./disk-usage.js";
import { startupPrograms } from "./startup-programs.js";

/**
 * Unified tool definition interface.
 * Both MCP and HTTP transports consume this registry.
 */
export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, z.ZodTypeAny>;
  handler: (params: Record<string, unknown>) => Promise<ToolResponse>;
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
];

/**
 * Get a tool definition by name.
 */
export function getToolByName(name: string): ToolDefinition | undefined {
  return toolRegistry.find((t) => t.name === name);
}

/**
 * Get all tool definitions formatted as OpenAI function-calling tool objects.
 */
export function getToolsAsOpenAIFormat(): object[] {
  return toolRegistry.map((tool) => {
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
