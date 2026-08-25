# Adding a New Tool to WinFolio

## Step-by-Step

### 1. Create the tool file

Create `src/tools/<tool-name>.ts` using kebab-case. Follow this template:

```typescript
import { runPowerShell } from "../powershell.js";

interface MyToolResult {
  summary: string;
  recommendations: string[];
  // ... tool-specific data fields
}

export async function myTool(params: { /* optional params */ }): Promise<MyToolResult> {
  const command = `<PowerShell command here>`;

  const result = await runPowerShell(command);

  if (!result.success) {
    throw new Error(`Failed to get data: ${result.error}`);
  }

  // Parse result.data, build summary and recommendations
  const recommendations: string[] = [];

  // Always provide actionable recommendations, not just raw data
  if (/* some condition */) {
    recommendations.push("Specific action the user should take.");
  }

  if (recommendations.length === 0) {
    recommendations.push("Everything looks good. No action needed.");
  }

  return {
    summary: "Human-readable summary of findings",
    recommendations,
    // ... parsed data
  };
}
```

### 2. Register the tool in `registry.ts`

Add an import at the top:
```typescript
import { myTool } from "./my-tool.js";
```

Add an entry to the `toolRegistry` array:
```typescript
{
  name: "my_tool",
  description: "One-line description of what this tool does and why it's useful",
  parameters: {
    // Use zod schemas for any parameters
    search: z.string().optional().describe("What to search for"),
  },
  handler: async (params) => {
    const result = await myTool({ search: params.search as string | undefined });
    return {
      summary: result.summary,
      recommendations: result.recommendations,
      data: result.someData,
    };
  },
  // Add this line ONLY for write/destructive operations:
  // category: "action",
},
```

### 3. Add keyword detection (HTTP mode)

In `http-server.ts`, add a regex pattern to `detectToolFromMessage()`:
```typescript
if (lower.match(/\b(relevant|keywords|for|this|tool)\b/)) {
  return getToolByName("my_tool") || null;
}
```

### 4. Update README

Add the tool to the appropriate category table in `README.md`. Update the tool count badge if it changed.

### 5. Build and verify

```bash
npm run build
node dist/index.js --list-tools   # confirm tool appears
```

## Rules & Patterns

- **Graceful degradation**: If a feature might not be installed (Docker, WSL, etc.), detect that and return a helpful message instead of crashing.
- **Protected operations**: For action tools, add safety checks (e.g., `kill_process` refuses to kill `csrss.exe`).
- **Data size**: Slice large arrays before returning in `data` (e.g., `.slice(0, 30)`). The summary should contain the key insights.
- **PowerShell style**: Prefer pipeline-style PS commands. Always use `ForEach-Object { [PSCustomObject]@{...} }` to shape output for clean JSON parsing.
- **Timeouts**: Default is 15s. For slow operations (disk scans, network checks), pass `{ timeout: 30000 }` or higher to `runPowerShell()`.
- **Array results**: Use `runPowerShellArray()` when your PS command might return 0, 1, or many objects — PowerShell doesn't wrap single results in an array by default.
