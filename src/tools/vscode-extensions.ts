import { runPowerShell } from "../powershell.js";

interface VscodeExtension {
  id: string;
  name: string;
  publisher: string;
  version: string;
  enabled: boolean;
}

interface VscodeExtensionsResult {
  installed: boolean;
  extensions: VscodeExtension[];
  totalCount: number;
  disabledCount: number;
  summary: string;
  recommendations: string[];
}

// Extensions known to be resource-heavy
const HEAVY_EXTENSIONS: Record<string, string> = {
  "ms-python.python": "Python — can be heavy if many workspaces are open",
  "ms-vscode.cpptools": "C/C++ IntelliSense — known for high CPU on large projects",
  "github.copilot": "GitHub Copilot — uses network and some CPU for suggestions",
  "ms-dotnettools.csharp": "C# OmniSharp — significant memory for large .NET solutions",
  "ms-azuretools.vscode-docker": "Docker — polls daemon frequently",
  "ms-vscode-remote.remote-wsl": "Remote WSL — runs full server in WSL",
  "ms-vscode-remote.remote-ssh": "Remote SSH — runs full server on remote host",
  "vscodevim.vim": "Vim emulation — adds input processing overhead",
  "eamodio.gitlens": "GitLens — can be slow on very large repos with many authors",
};

// Deprecated or superseded extensions
const DEPRECATED_EXTENSIONS: Record<string, string> = {
  "dbaeumer.vscode-eslint": "",
  "ms-vscode.vscode-typescript-tslint-plugin": "TSLint is deprecated — use ESLint with @typescript-eslint",
  "eg2.tslint": "TSLint is deprecated — switch to ESLint",
  "msjsdiag.debugger-for-chrome": "Deprecated — use built-in JS debugger",
  "ms-vscode.atom-keybindings": "Rarely maintained",
};

export async function vscodeExtensions(): Promise<VscodeExtensionsResult> {
  // Check if VS Code CLI is available
  const checkCommand = `$code = Get-Command code -ErrorAction SilentlyContinue; if ($code) { "installed" } else { "not-installed" }`;
  const checkResult = await runPowerShell(checkCommand, { parseJson: false });

  if (!checkResult.success || String(checkResult.data).trim() === "not-installed") {
    return {
      installed: false,
      extensions: [],
      totalCount: 0,
      disabledCount: 0,
      summary: "VS Code is not installed or 'code' is not in PATH.",
      recommendations: [
        "VS Code CLI not found. If VS Code is installed, add it to PATH via: Code > Command Palette > 'Shell Command: Install code command in PATH'",
      ],
    };
  }

  // List extensions
  const listCommand = `code --list-extensions --show-versions 2>$null`;
  const result = await runPowerShell(listCommand, { parseJson: false, timeout: 15000 });

  if (!result.success) {
    throw new Error(`Failed to list VS Code extensions: ${result.error}`);
  }

  const extensions: VscodeExtension[] = [];
  const output = String(result.data || "").trim();
  const lines = output.split("\n").filter(Boolean);

  for (const line of lines) {
    const trimmed = line.trim();
    // Format: publisher.name@version
    const atIndex = trimmed.lastIndexOf("@");
    if (atIndex === -1) continue;

    const id = trimmed.substring(0, atIndex).toLowerCase();
    const version = trimmed.substring(atIndex + 1);
    const dotIndex = id.indexOf(".");
    const publisher = dotIndex > -1 ? id.substring(0, dotIndex) : "";
    const name = dotIndex > -1 ? id.substring(dotIndex + 1) : id;

    extensions.push({
      id,
      name,
      publisher,
      version,
      enabled: true, // code --list-extensions only shows enabled ones
    });
  }

  // Build recommendations
  const recommendations: string[] = [];

  // Check for heavy extensions
  const heavy = extensions.filter((e) => HEAVY_EXTENSIONS[e.id]);
  if (heavy.length > 3) {
    recommendations.push(
      `${heavy.length} resource-heavy extensions installed. If VS Code feels slow, consider disabling unused ones.`
    );
  }

  // Check for deprecated extensions
  const deprecated = extensions.filter((e) => DEPRECATED_EXTENSIONS[e.id] !== undefined && DEPRECATED_EXTENSIONS[e.id] !== "");
  if (deprecated.length > 0) {
    for (const ext of deprecated) {
      recommendations.push(`⚠️ ${ext.id}: ${DEPRECATED_EXTENSIONS[ext.id]}`);
    }
  }

  if (extensions.length > 50) {
    recommendations.push(
      `${extensions.length} extensions installed — that's a lot. Extensions you don't actively use slow down startup. Consider workspace-specific extension profiles.`
    );
  } else if (extensions.length > 30) {
    recommendations.push(
      `${extensions.length} extensions installed. Use VS Code Profiles to keep different extension sets for different workflows.`
    );
  }

  // Check for duplicate/overlapping functionality
  const formatters = extensions.filter((e) =>
    e.id.includes("prettier") || e.id.includes("beautify") || e.id.includes("formatter")
  );
  if (formatters.length > 2) {
    recommendations.push(
      `Multiple formatters detected: ${formatters.map((f) => f.id).join(", ")}. Having conflicting formatters causes confusion.`
    );
  }

  if (recommendations.length === 0) {
    recommendations.push("VS Code extension setup looks clean and well-curated.");
  }

  // Build summary
  const summaryLines = [
    `VS Code Extensions: ${extensions.length} installed`,
    "",
    ...extensions.slice(0, 25).map((e) => {
      const flag = DEPRECATED_EXTENSIONS[e.id] !== undefined && DEPRECATED_EXTENSIONS[e.id] !== "" ? " ⚠️" : HEAVY_EXTENSIONS[e.id] ? " 🔸" : "";
      return `  - ${e.id}@${e.version}${flag}`;
    }),
  ];

  if (extensions.length > 25) {
    summaryLines.push(`  ... and ${extensions.length - 25} more`);
  }

  return {
    installed: true,
    extensions,
    totalCount: extensions.length,
    disabledCount: 0,
    summary: summaryLines.join("\n"),
    recommendations,
  };
}
