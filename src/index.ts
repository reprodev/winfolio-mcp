#!/usr/bin/env node

import { platform } from "node:os";

// Platform check — WinFolio only works on Windows
if (platform() !== "win32") {
  console.error("[winfolio-mcp] Error: This server requires Windows (detected: " + platform() + ")");
  console.error("[winfolio-mcp] WinFolio uses PowerShell and Windows-specific APIs for system diagnostics.");
  process.exit(1);
}

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { toolRegistry, formatToolResponse, getActiveTools, enableActions } from "./tools/registry.js";
import { startHttpServer } from "./http-server.js";
import { VERSION } from "./version.js";

const args = process.argv.slice(2);
const serveMode = args.includes("--serve");
const allowActions = args.includes("--allow-actions");
const versionFlag = args.includes("--version") || args.includes("-v");
const listToolsFlag = args.includes("--list-tools");
const portArg = args.find((a) => a.startsWith("--port="));
const port = portArg ? parseInt(portArg.split("=")[1], 10) : 7890;

// --version: print version and exit
if (versionFlag) {
  console.log(`winfolio-mcp v${VERSION}`);
  console.log(`Tools: ${toolRegistry.length} total (${toolRegistry.filter((t) => t.category !== "action").length} diagnostics, ${toolRegistry.filter((t) => t.category === "action").length} actions)`);
  console.log(`Transports: MCP stdio (default), HTTP (--serve)`);
  process.exit(0);
}

// --list-tools: print all tools with descriptions and exit
if (listToolsFlag) {
  // Enable actions to show all tools
  enableActions();
  console.log(`winfolio-mcp — ${toolRegistry.length} tools\n`);
  console.log("DIAGNOSTIC TOOLS:");
  for (const tool of toolRegistry.filter((t) => t.category !== "action")) {
    console.log(`  ${tool.name.padEnd(28)} ${tool.description.substring(0, 80)}`);
  }
  console.log("\nACTION TOOLS (require --allow-actions):");
  for (const tool of toolRegistry.filter((t) => t.category === "action")) {
    console.log(`  ${tool.name.padEnd(28)} ${tool.description.substring(0, 80)}`);
  }
  process.exit(0);
}

// Enable action tools if flag is present
if (allowActions) {
  enableActions();
  console.error("[winfolio-mcp] Action tools ENABLED (--allow-actions). Write operations are available.");
}

if (serveMode) {
  // HTTP server mode for local LLMs (Ollama, LM Studio, Open WebUI, etc.)
  startHttpServer(port);
} else {
  // MCP stdio mode (Claude, Kiro, Cursor, etc.)
  const server = new McpServer({
    name: "winfolio-mcp",
    version: VERSION,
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
    console.error("[winfolio-mcp] Server started on stdio transport");
  }).catch((error) => {
    console.error("[winfolio-mcp] Fatal error:", error);
    process.exit(1);
  });
}
