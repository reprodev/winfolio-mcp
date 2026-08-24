import { runPowerShell } from "../powershell.js";

interface OllamaModel {
  name: string;
  size: string;
  sizeMB: number;
  modified: string;
  quantization: string;
  family: string;
}

interface OllamaModelsResult {
  installed: boolean;
  running: boolean;
  models: OllamaModel[];
  totalSizeGB: number;
  summary: string;
  recommendations: string[];
}

export async function ollamaModels(): Promise<OllamaModelsResult> {
  // Check if Ollama is installed
  const checkCommand = `$ollama = Get-Command ollama -ErrorAction SilentlyContinue; if ($ollama) { "installed" } else { "not-installed" }`;
  const checkResult = await runPowerShell(checkCommand, { parseJson: false });

  if (!checkResult.success || String(checkResult.data).trim() === "not-installed") {
    return {
      installed: false,
      running: false,
      models: [],
      totalSizeGB: 0,
      summary: "Ollama is not installed on this system.",
      recommendations: [
        "Ollama is not installed. Download from https://ollama.com to run local LLMs.",
        "After installation, use 'ollama pull <model>' to download models (e.g., 'ollama pull llama3.1').",
      ],
    };
  }

  // Check if Ollama is running by listing models (will fail if daemon is down)
  const listCommand = `ollama list 2>&1`;
  const listResult = await runPowerShell(listCommand, { parseJson: false, timeout: 10000 });

  if (!listResult.success || String(listResult.data).toLowerCase().includes("error")) {
    return {
      installed: true,
      running: false,
      models: [],
      totalSizeGB: 0,
      summary: "Ollama is installed but the service is not running.",
      recommendations: [
        "Ollama daemon is not running. Start it with 'ollama serve' or launch the Ollama app.",
        "On Windows, Ollama usually runs as a background app — check the system tray.",
      ],
    };
  }

  // Parse the output of 'ollama list'
  // Format: NAME    ID    SIZE    MODIFIED
  const models: OllamaModel[] = [];
  const output = String(listResult.data).trim();
  const lines = output.split("\n").slice(1); // Skip header

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    // Split by whitespace (columns are space-separated)
    const parts = trimmed.split(/\s{2,}/).filter(Boolean);
    if (parts.length < 3) continue;

    const name = parts[0] || "";
    // parts[1] is the ID hash
    const sizeStr = parts[2] || "";
    const modified = parts[3] || "";

    // Parse size string (e.g., "4.7 GB", "1.3 GB")
    let sizeMB = 0;
    const sizeMatch = sizeStr.match(/([\d.]+)\s*(GB|MB|TB)/i);
    if (sizeMatch) {
      const val = parseFloat(sizeMatch[1]);
      const unit = sizeMatch[2].toUpperCase();
      if (unit === "TB") sizeMB = val * 1024 * 1024;
      else if (unit === "GB") sizeMB = val * 1024;
      else sizeMB = val;
    }

    // Extract quantization and family from model name
    const quantization = extractQuantization(name);
    const family = extractFamily(name);

    models.push({
      name,
      size: sizeStr,
      sizeMB,
      modified,
      quantization,
      family,
    });
  }

  const totalSizeGB = models.reduce((sum, m) => sum + m.sizeMB, 0) / 1024;

  // Try to get running models
  let runningModels: string[] = [];
  try {
    const psCommand = `ollama ps 2>&1`;
    const psResult = await runPowerShell(psCommand, { parseJson: false, timeout: 5000 });
    if (psResult.success && psResult.data) {
      const psLines = String(psResult.data).trim().split("\n").slice(1);
      runningModels = psLines.map((l) => l.split(/\s{2,}/)[0]).filter(Boolean);
    }
  } catch {
    // ollama ps not available in older versions
  }

  // Build recommendations
  const recommendations: string[] = [];

  if (models.length === 0) {
    recommendations.push(
      "No models downloaded yet. Try 'ollama pull llama3.1' for a good general-purpose model."
    );
  }

  if (totalSizeGB > 50) {
    recommendations.push(
      `Models are using ${totalSizeGB.toFixed(1)}GB of disk space. Remove unused models with 'ollama rm <name>' to free space.`
    );
  }

  // Check for old/large models that might be replaced
  const largeModels = models.filter((m) => m.sizeMB > 10 * 1024);
  if (largeModels.length > 0) {
    recommendations.push(
      `Large models (>10GB): ${largeModels.map((m) => `${m.name} (${m.size})`).join(", ")}. ` +
        `Consider smaller quantized versions if VRAM is limited.`
    );
  }

  // Quantization recommendations
  const fullPrecision = models.filter((m) => m.quantization === "fp16" || m.quantization === "fp32");
  if (fullPrecision.length > 0) {
    recommendations.push(
      `Full-precision models detected: ${fullPrecision.map((m) => m.name).join(", ")}. ` +
        `Quantized versions (Q4_K_M, Q5_K_M) offer similar quality with much less RAM.`
    );
  }

  if (runningModels.length > 0) {
    recommendations.push(`Currently loaded in memory: ${runningModels.join(", ")}`);
  }

  if (recommendations.length === 0) {
    recommendations.push("Ollama setup looks good. Models are available and ready.");
  }

  // Build summary
  const summaryLines = [
    `Ollama: Running | ${models.length} model(s) installed | ${totalSizeGB.toFixed(1)}GB total`,
    "",
    "Models:",
    ...models.map(
      (m) => `  - ${m.name} [${m.size}]${m.quantization ? ` (${m.quantization})` : ""} — modified ${m.modified}`
    ),
  ];

  if (runningModels.length > 0) {
    summaryLines.push("", `Currently loaded: ${runningModels.join(", ")}`);
  }

  return {
    installed: true,
    running: true,
    models,
    totalSizeGB,
    summary: summaryLines.join("\n"),
    recommendations,
  };
}

function extractQuantization(name: string): string {
  // Common quantization patterns in model names
  const patterns = [
    /\b(q2_k|q3_k_s|q3_k_m|q3_k_l|q4_0|q4_1|q4_k_s|q4_k_m|q5_0|q5_1|q5_k_s|q5_k_m|q6_k|q8_0|fp16|fp32)\b/i,
    /:(q\d[_\w]*)/i,
  ];

  for (const pattern of patterns) {
    const match = name.match(pattern);
    if (match) return match[1].toLowerCase();
  }

  return "";
}

function extractFamily(name: string): string {
  // Extract base model family
  const families = [
    "llama", "mistral", "mixtral", "phi", "gemma", "qwen", "codellama",
    "deepseek", "vicuna", "orca", "neural-chat", "starling", "solar",
    "dolphin", "nous-hermes", "openchat", "zephyr", "yi", "command-r",
  ];

  const lower = name.toLowerCase();
  for (const family of families) {
    if (lower.includes(family)) return family;
  }

  // Return first part before colon or slash
  return name.split(/[:/]/)[0] || name;
}
