#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { toolRegistry, formatToolResponse } from "./tools/registry.js";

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

// Register all tools from the unified registry
for (const tool of toolRegistry) {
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

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("[winpulse-mcp] Server started on stdio transport");
}

main().catch((error) => {
  console.error("[winpulse-mcp] Fatal error:", error);
  process.exit(1);
});
