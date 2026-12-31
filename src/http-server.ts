import { Hono } from "hono";
import { cors } from "hono/cors";
import { serve } from "@hono/node-server";
import { VERSION } from "./version.js";
import {
  getToolByName,
  getToolsAsOpenAIFormat,
  getActiveTools,
  formatToolResponse,
  type ToolDefinition,
} from "./tools/registry.js";

interface ChatMessage {
  role: string;
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
}

interface ToolCall {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
}

/**
 * Start the OpenAI-compatible HTTP server for local LLMs.
 */
export function startHttpServer(port: number = 7890): void {
  const app = new Hono();

  // Enable CORS for local web UIs (Open WebUI, etc.)
  app.use("*", cors());

  // Health check
  app.get("/", (c) => {
    return c.json({
      name: "winfolio-mcp",
      version: VERSION,
      description: "Windows System Health MCP Server — OpenAI-compatible HTTP mode",
      endpoints: {
        "GET /v1/tools": "List available tools in OpenAI function-calling format",
        "POST /v1/tools/:name": "Directly invoke a tool by name",
        "POST /v1/chat/completions": "OpenAI-compatible chat completions with tool execution",
      },
      tools: getActiveTools().map((t) => t.name),
    });
  });

  // List tools in OpenAI function-calling format
  app.get("/v1/tools", (c) => {
    return c.json({
      tools: getToolsAsOpenAIFormat(),
      count: getActiveTools().length,
    });
  });

  // Directly invoke a tool by name (simple REST endpoint)
  app.post("/v1/tools/:name", async (c) => {
    const name = c.req.param("name");
    const tool = getToolByName(name);

    if (!tool) {
      return c.json(
        { error: `Tool '${name}' not found. Available: ${getActiveTools().map((t) => t.name).join(", ")}` },
        404
      );
    }

    let params: Record<string, unknown> = {};
    try {
      const body = await c.req.json();
      params = body || {};
    } catch {
      // No body or invalid JSON — use empty params
    }

    try {
      const response = await tool.handler(params);
      return c.json({
        tool: name,
        result: {
          summary: response.summary,
          recommendations: response.recommendations,
          data: response.data,
        },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return c.json({ error: message }, 500);
    }
  });

  // OpenAI-compatible chat completions endpoint
  app.post("/v1/chat/completions", async (c) => {
    const body = await c.req.json();
    const messages: ChatMessage[] = body.messages || [];
    const requestId = `chatcmpl-${Date.now()}`;

    // Check if the last message contains tool_calls that need execution
    const lastMessage = messages[messages.length - 1];

    if (lastMessage?.tool_calls && lastMessage.tool_calls.length > 0) {
      // Execute tool calls and return results
      const toolResults: ChatMessage[] = [];

      for (const toolCall of lastMessage.tool_calls) {
        const tool = getToolByName(toolCall.function.name);

        if (!tool) {
          toolResults.push({
            role: "tool",
            tool_call_id: toolCall.id,
            content: JSON.stringify({ error: `Tool '${toolCall.function.name}' not found` }),
          });
          continue;
        }

        let params: Record<string, unknown> = {};
        try {
          params = JSON.parse(toolCall.function.arguments || "{}");
        } catch {
          // Invalid JSON args
        }

        try {
          const response = await tool.handler(params);
          const formatted = formatToolResponse(toolCall.function.name, response);
          toolResults.push({
            role: "tool",
            tool_call_id: toolCall.id,
            content: formatted,
          });
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          toolResults.push({
            role: "tool",
            tool_call_id: toolCall.id,
            content: JSON.stringify({ error: message }),
          });
        }
      }

      // Return tool results in OpenAI format
      return c.json({
        id: requestId,
        object: "chat.completion",
        created: Math.floor(Date.now() / 1000),
        model: "winfolio-mcp",
        choices: [
          {
            index: 0,
            message: {
              role: "assistant",
              content: toolResults.map((r) => r.content).join("\n\n---\n\n"),
            },
            finish_reason: "stop",
          },
        ],
        usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
      });
    }

    // If no tool_calls, return available tools so the LLM knows what to call
    // This acts as a "tools available" response
    const userMessage = messages.find((m) => m.role === "user");
    const userContent = userMessage?.content || "";

    // Auto-detect which tool to suggest based on user message
    const suggestedTool = detectToolFromMessage(userContent);

    if (suggestedTool) {
      // Execute the suggested tool directly and return the result
      try {
        const response = await suggestedTool.handler({});
        const formatted = formatToolResponse(suggestedTool.name, response);

        return c.json({
          id: requestId,
          object: "chat.completion",
          created: Math.floor(Date.now() / 1000),
          model: "winfolio-mcp",
          choices: [
            {
              index: 0,
              message: {
                role: "assistant",
                content: formatted,
              },
              finish_reason: "stop",
            },
          ],
          usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return c.json({
          id: requestId,
          object: "chat.completion",
          created: Math.floor(Date.now() / 1000),
          model: "winfolio-mcp",
          choices: [
            {
              index: 0,
              message: { role: "assistant", content: `Error: ${message}` },
              finish_reason: "stop",
            },
          ],
          usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
        });
      }
    }

    // No tool detected — return help message with available tools
    return c.json({
      id: requestId,
      object: "chat.completion",
      created: Math.floor(Date.now() / 1000),
      model: "winfolio-mcp",
      choices: [
        {
          index: 0,
          message: {
            role: "assistant",
            content: [
              "I'm WinFolio — a Windows system health assistant. I can help with:",
              "",
              ...getActiveTools().map((t) => `- **${t.name}**: ${t.description}`),
              "",
              "Ask me something like 'How is my system doing?' or 'What's using all my RAM?'",
            ].join("\n"),
          },
          finish_reason: "stop",
        },
      ],
      usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
    });
  });

  // Start server
  console.error(`[winfolio-mcp] HTTP server starting on http://localhost:${port}`);
  console.error(`[winfolio-mcp] Endpoints:`);
  console.error(`  GET  http://localhost:${port}/           — Server info`);
  console.error(`  GET  http://localhost:${port}/v1/tools   — List tools (OpenAI format)`);
  console.error(`  POST http://localhost:${port}/v1/tools/:name — Invoke a tool directly`);
  console.error(`  POST http://localhost:${port}/v1/chat/completions — Chat completions`);
  console.error(``);

  serve({ fetch: app.fetch, port });

  console.error(`[winfolio-mcp] Server running. Press Ctrl+C to stop.`);
}

/**
 * Simple keyword detection to auto-route user messages to the right tool.
 * Used when LLMs don't support function calling directly.
 */
function detectToolFromMessage(message: string): ToolDefinition | null {
  const lower = message.toLowerCase();

  if (lower.match(/\b(overview|health|status|how.*(system|computer|pc|machine))\b/)) {
    return getToolByName("system_overview") || null;
  }
  if (lower.match(/\b(process|ram|memory|cpu|slow|consuming|hog|using.*resource)\b/)) {
    return getToolByName("top_processes") || null;
  }
  if (lower.match(/\b(port|listening|conflict|3000|8080|5173|server.*start)\b/)) {
    return getToolByName("port_check") || null;
  }
  if (lower.match(/\b(service|running|stopped|windows.*service|defender|firewall)\b/)) {
    return getToolByName("services_status") || null;
  }
  if (lower.match(/\b(error|event.*log|crash|warning|blue.*screen|bsod)\b/)) {
    return getToolByName("event_log_errors") || null;
  }
  if (lower.match(/\b(disk|space|storage|drive|full|cleanup|free.*space)\b/)) {
    return getToolByName("disk_usage") || null;
  }
  if (lower.match(/\b(startup|boot|login|start.*program|slow.*boot)\b/)) {
    return getToolByName("startup_programs") || null;
  }

  // Additional diagnostics
  if (lower.match(/\b(network|ip|dns|gateway|adapter|wifi|ethernet|internet.*connect)\b/)) {
    return getToolByName("network_info") || null;
  }
  if (lower.match(/\b(gpu|graphics|video.*card|nvidia|amd|radeon|geforce|display.*driver)\b/)) {
    return getToolByName("gpu_status") || null;
  }
  if (lower.match(/\b(docker|container|image|compose|daemon)\b/)) {
    return getToolByName("docker_status") || null;
  }
  if (lower.match(/\b(wsl|linux|ubuntu|debian|subsystem)\b/)) {
    return getToolByName("wsl_status") || null;
  }
  if (lower.match(/\b(installed|software|program|app|uninstall|what.*(installed|have))\b/)) {
    return getToolByName("installed_software") || null;
  }
  if (lower.match(/\b(update|patch|windows.*update|kb\d|pending.*update|security.*update)\b/)) {
    return getToolByName("windows_updates") || null;
  }
  if (lower.match(/\b(battery|charge|charging|power.*level|unplug|laptop.*power)\b/)) {
    return getToolByName("battery_status") || null;
  }
  if (lower.match(/\b(scheduled.*task|cron|task.*scheduler|job.*failed|task.*fail)\b/)) {
    return getToolByName("scheduled_tasks") || null;
  }
  if (lower.match(/\b(firewall|blocked|inbound|outbound|security.*rule|network.*protect)\b/)) {
    return getToolByName("firewall_status") || null;
  }
  if (lower.match(/\b(uptime|reboot|restart.*history|crash|unexpected.*shutdown|stability|how.*long.*running)\b/)) {
    return getToolByName("uptime_history") || null;
  }
  if (lower.match(/\b(baseline|performance.*compare|snapshot|degradat|benchmark|monitor)\b/)) {
    return getToolByName("performance_baseline") || null;
  }
  if (lower.match(/\b(ollama|local.*model|llm.*model|what.*model|model.*list)\b/)) {
    return getToolByName("ollama_models") || null;
  }
  if (lower.match(/\b(bluetooth|bt|paired|wireless.*mouse|wireless.*headphone|airpod)\b/)) {
    return getToolByName("bluetooth_devices") || null;
  }
  if (lower.match(/\b(audio|sound|speaker|microphone|headphone|volume|playback|recording.*device)\b/)) {
    return getToolByName("audio_devices") || null;
  }
  if (lower.match(/\b(display|monitor|screen|resolution|refresh.*rate|scaling|dpi|multi.*monitor)\b/)) {
    return getToolByName("display_info") || null;
  }
  if (lower.match(/\b(env|environment.*var|path.*variable|path.*analys|duplicate.*path)\b/)) {
    return getToolByName("environment_variables") || null;
  }
  if (lower.match(/\b(cert|certificate|ssl|expir.*cert|tls|ca|trust)\b/)) {
    return getToolByName("certificate_store") || null;
  }
  if (lower.match(/\b(git.*repo|uncommit|unpush|dirty.*repo|stash|git.*status.*all)\b/)) {
    return getToolByName("git_repos") || null;
  }
  if (lower.match(/\b(share|smb|network.*share|file.*share|exposed|shared.*folder)\b/)) {
    return getToolByName("open_shares") || null;
  }
  if (lower.match(/\b(restore.*point|system.*restore|rollback|recovery.*point)\b/)) {
    return getToolByName("system_restore_points") || null;
  }
  if (lower.match(/\b(memory.*leak|handle.*leak|growing.*memory|runaway.*memory)\b/)) {
    return getToolByName("memory_leaks") || null;
  }
  if (lower.match(/\b(large.*file|big.*file|biggest.*file|what.*taking.*space|file.*size)\b/)) {
    return getToolByName("large_files") || null;
  }
  if (lower.match(/\b(duplicate|dup.*file|same.*file|identical.*file|wasted.*space)\b/)) {
    return getToolByName("duplicate_files") || null;
  }
  if (lower.match(/\b(wifi|wi-fi|wireless.*network|ssid|signal.*strength|saved.*network)\b/)) {
    return getToolByName("wifi_networks") || null;
  }
  if (lower.match(/\b(hosts.*file|hosts.*entry|redirect|blocked.*site|dns.*hijack)\b/)) {
    return getToolByName("hosts_file") || null;
  }
  if (lower.match(/\b(active.*connect|netstat|established|tcp.*connect|who.*connect)\b/)) {
    return getToolByName("active_connections") || null;
  }
  if (lower.match(/\b(vpn|virtual.*private|tunnel|wireguard|openvpn|cisco.*anyconnect)\b/)) {
    return getToolByName("vpn_status") || null;
  }
  if (lower.match(/\b(proxy|wpad|pac.*file|http_proxy|system.*proxy)\b/)) {
    return getToolByName("proxy_settings") || null;
  }
  if (lower.match(/\b(network.*speed|link.*speed|bandwidth|throughput|slow.*network|adapter.*speed)\b/)) {
    return getToolByName("network_speed") || null;
  }
  if (lower.match(/\b(temperature|thermal|overheat|cpu.*temp|hot|cooling|fan)\b/)) {
    return getToolByName("thermal_status") || null;
  }
  if (lower.match(/\b(license|activation|activated|product.*key|genuine|edition)\b/)) {
    return getToolByName("windows_license") || null;
  }
  if (lower.match(/\b(page.*file|virtual.*memory|commit.*charge|swap|page.*fault)\b/)) {
    return getToolByName("virtual_memory") || null;
  }
  if (lower.match(/\b(time.*sync|ntp|clock.*skew|w32time|time.*drift|wrong.*time)\b/)) {
    return getToolByName("time_sync") || null;
  }
  if (lower.match(/\b(system.*error|critical.*error|recent.*error|error.*log.*categor)\b/)) {
    return getToolByName("system_errors") || null;
  }
  if (lower.match(/\b(ram.*detail|dimm|memory.*slot|memory.*speed|ddr|upgrade.*ram|how.*much.*ram)\b/)) {
    return getToolByName("ram_details") || null;
  }
  if (lower.match(/\b(bios|uefi|secure.*boot|tpm|firmware|legacy.*boot)\b/)) {
    return getToolByName("bios_info") || null;
  }
  if (lower.match(/\b(clipboard|copied|paste.*history|clip.*history|win.*v)\b/)) {
    return getToolByName("clipboard_history") || null;
  }
  if (lower.match(/\b(recent.*file|recently.*open|last.*open|quick.*access|recent.*doc)\b/)) {
    return getToolByName("recent_files") || null;
  }
  if (lower.match(/\b(power.*plan|power.*saver|high.*performance|throttl|balanced.*plan|battery.*mode)\b/)) {
    return getToolByName("power_plan") || null;
  }
  if (lower.match(/\b(crash.*dump|bsod|blue.*screen|minidump|memory\.dmp)\b/)) {
    return getToolByName("crash_dumps") || null;
  }
  if (lower.match(/\b(pending.*reboot|need.*restart|reboot.*required|restart.*pending)\b/)) {
    return getToolByName("pending_reboots") || null;
  }
  if (lower.match(/\b(slow.*boot|boot.*slow|startup.*slow|boot.*time|boot.*analysis)\b/)) {
    return getToolByName("slow_boot_analysis") || null;
  }
  if (lower.match(/\b(user.*account|local.*user|admin.*account|password.*age|who.*admin)\b/)) {
    return getToolByName("user_accounts") || null;
  }
  if (lower.match(/\b(defender|antivirus|malware|virus|threat|real.?time.*protect|definition)\b/)) {
    return getToolByName("defender_status") || null;
  }
  if (lower.match(/\b(bitlocker|encrypt.*drive|drive.*encrypt|disk.*encrypt|device.*encrypt)\b/)) {
    return getToolByName("bitlocker_status") || null;
  }
  if (lower.match(/\b(exploit.*protect|dep|aslr|cfg|memory.*integrit|hvci|mitigation)\b/)) {
    return getToolByName("exploit_protection") || null;
  }
  if (lower.match(/\b(privacy|telemetry|advertis.*id|location.*track|data.*collect)\b/)) {
    return getToolByName("privacy_settings") || null;
  }
  if (lower.match(/\b(powershell.*profile|ps.*profile|\$profile|profile.*load|slow.*powershell)\b/)) {
    return getToolByName("powershell_profile") || null;
  }
  if (lower.match(/\b(font|typeface|installed.*font|system.*font)\b/)) {
    return getToolByName("font_list") || null;
  }
  if (lower.match(/\b(usb|usb.*device|flash.*drive|external.*drive|eject)\b/)) {
    return getToolByName("usb_devices") || null;
  }
  if (lower.match(/\b(disk.*health|smart|drive.*fail|ssd.*wear|hdd.*health|power.*on.*hour)\b/)) {
    return getToolByName("disk_health") || null;
  }
  if (lower.match(/\b(task.*manager|performance.*tab|all.*in.*one|quick.*snapshot|system.*snapshot)\b/)) {
    return getToolByName("task_manager_summary") || null;
  }
  if (lower.match(/\b(screen.*record|screen.*shar|streaming|obs|being.*record|someone.*watch)\b/)) {
    return getToolByName("screen_recording") || null;
  }
  if (lower.match(/\b(startup.*service|auto.*start.*service|boot.*service|service.*boot|failed.*service.*start)\b/)) {
    return getToolByName("startup_services") || null;
  }
  if (lower.match(/\b(sdk|runtime|dev.*environment|what.*(installed|have).*lang|node.*version|python.*version|java.*version)\b/)) {
    return getToolByName("dev_environments") || null;
  }
  if (lower.match(/\b(npm.*global|global.*package|npm.*list|npx)\b/)) {
    return getToolByName("npm_global_packages") || null;
  }
  if (lower.match(/\b(vscode.*ext|vs.*code.*ext|extension|code.*plugin)\b/)) {
    return getToolByName("vscode_extensions") || null;
  }
  if (lower.match(/\b(ssh.*key|id_rsa|id_ed25519|ssh.*agent|ssh.*config)\b/)) {
    return getToolByName("ssh_keys") || null;
  }
  if (lower.match(/\b(wsl.*disk|wsl.*vhd|wsl.*space|wsl.*size|ext4.*vhdx)\b/)) {
    return getToolByName("wsl_disk_usage") || null;
  }
  if (lower.match(/\b(localhost.*server|dev.*server|what.*running.*local|local.*port)\b/)) {
    return getToolByName("localhost_servers") || null;
  }
  if (lower.match(/\b(dotnet.*sdk|\.net.*sdk|dotnet.*runtime|dotnet.*version|global.*json)\b/)) {
    return getToolByName("dotnet_sdks") || null;
  }
  if (lower.match(/\b(windows.*feature|optional.*feature|hyper.*v.*enable|iis.*enable|sandbox)\b/)) {
    return getToolByName("windows_features") || null;
  }
  if (lower.match(/\b(startup.*impact|boot.*impact|startup.*slow|login.*slow|startup.*item)\b/)) {
    return getToolByName("startup_impact") || null;
  }
  if (lower.match(/\b(driver.*issue|driver.*problem|missing.*driver|outdated.*driver|device.*error)\b/)) {
    return getToolByName("driver_issues") || null;
  }
  if (lower.match(/\b(search.*index|windows.*search|indexer|search.*slow|cortana.*search)\b/)) {
    return getToolByName("windows_search") || null;
  }
  if (lower.match(/\b(report|export|generate.*report|health.*report|markdown.*report|full.*scan)\b/)) {
    return getToolByName("system_report") || null;
  }

  // Action tools (only match if actions are enabled)
  if (lower.match(/\b(kill|terminate|end|stop).*(process|task|pid)\b/)) {
    return getToolByName("kill_process") || null;
  }
  if (lower.match(/\b(restart|start|stop).*(service|svc)\b/)) {
    return getToolByName("restart_service") || null;
  }
  if (lower.match(/\b(free|release|clear|kill).*(port)\b/)) {
    return getToolByName("free_port") || null;
  }
  if (lower.match(/\b(clear|clean|delete|remove).*(temp|tmp|temporary)\b/)) {
    return getToolByName("clear_temp_files") || null;
  }
  if (lower.match(/\b(notify|toast|alert|notification|popup)\b/)) {
    return getToolByName("toast_notify") || null;
  }
  if (lower.match(/\b(flush.*dns|dns.*flush|clear.*dns|dns.*cache.*clear)\b/)) {
    return getToolByName("flush_dns") || null;
  }
  if (lower.match(/\b(recycle.*bin|empty.*trash|clear.*recycle|deleted.*files)\b/)) {
    return getToolByName("empty_recycle_bin") || null;
  }
  if (lower.match(/\b(dark.*mode|light.*mode|toggle.*theme|switch.*theme|night.*mode)\b/)) {
    return getToolByName("toggle_dark_mode") || null;
  }
  if (lower.match(/\b(restart.*computer|reboot.*now|schedule.*restart|shutdown.*restart|cancel.*restart)\b/)) {
    return getToolByName("restart_computer") || null;
  }
  if (lower.match(/\b(disable.*startup|enable.*startup|remove.*startup|stop.*startup.*item)\b/)) {
    return getToolByName("disable_startup_item") || null;
  }
  if (lower.match(/\b(create.*restore|new.*restore.*point|make.*restore|backup.*before)\b/)) {
    return getToolByName("create_restore_point") || null;
  }
  if (lower.match(/\b(set.*power.*plan|switch.*power.*plan|change.*power|ultimate.*performance)\b/)) {
    return getToolByName("set_power_plan") || null;
  }

  return null;
}
