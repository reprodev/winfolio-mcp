#!/usr/bin/env node

import { platform } from "node:os";

// Platform check — WinPulse only works on Windows
if (platform() !== "win32") {
  console.error("[winpulse-mcp] Error: This server requires Windows (detected: " + platform() + ")");
  console.error("[winpulse-mcp] WinPulse uses PowerShell and Windows-specific APIs for system diagnostics.");
  process.exit(1);
}

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { toolRegistry, formatToolResponse, getActiveTools, enableActions } from "./tools/registry.js";
import { startHttpServer } from "./http-server.js";

const args = process.argv.slice(2);
const serveMode = args.includes("--serve");
const allowActions = args.includes("--allow-actions");
const portArg = args.find((a) => a.startsWith("--port="));
const port = portArg ? parseInt(portArg.split("=")[1], 10) : 7890;

// Enable action tools if flag is present
if (allowActions) {
  enableActions();
  console.error("[winpulse-mcp] Action tools ENABLED (--allow-actions). Write operations are available.");
}

if (serveMode) {
  // HTTP server mode for local LLMs (Ollama, LM Studio, Open WebUI, etc.)
  startHttpServer(port);
} else {
  // MCP stdio mode (Claude, Kiro, Cursor, etc.)
  const server = new McpServer({
    name: "winpulse-mcp",
    version: "0.3.0",
  });

  // Register all active tools from the unified registry
  for (const tool of getActiveTools()) {
    server.tool(
      tool.name,
      tool.description,
      tool.parameters,
      async (params) => {
        try {
          const response = await tool.handler(params as Record<string, unknown>);
          const output = formatToolResponse(tool.name, response);
          return { content: [{ type: "text", text: output }] };
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          return { content: [{ type: "text", text: `Error: ${message}` }], isError: true };
        }
      }
    );
  }

  const transport = new StdioServerTransport();
  server.connect(transport).then(() => {
    console.error("[winpulse-mcp] Server started on stdio transport");
  }).catch((error) => {
    console.error("[winpulse-mcp] Fatal error:", error);
    process.exit(1);
  });
}
