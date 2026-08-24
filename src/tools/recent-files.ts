import { runPowerShell } from "../powershell.js";

interface RecentFile {
  name: string;
  path: string;
  accessed: string;
  sizeMB: number;
  extension: string;
}

interface RecentFilesResult {
  files: RecentFile[];
  totalCount: number;
  summary: string;
  recommendations: string[];
}

export async function recentFiles(params?: {
  count?: number;
  extension?: string;
}): Promise<RecentFilesResult> {
  const { count = 20, extension } = params || {};

  const extFilter = extension
    ? `| Where-Object { $_.Extension -eq "${extension.startsWith(".") ? extension : "." + extension}" }`
    : "";

  const command = `$recentPath = "$env:APPDATA\\Microsoft\\Windows\\Recent"
$files = @()

Get-ChildItem -Path $recentPath -Filter "*.lnk" -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 50 | ForEach-Object {
  try {
    $shell = New-Object -ComObject WScript.Shell
    $shortcut = $shell.CreateShortcut($_.FullName)
    $target = $shortcut.TargetPath
    if ($target -and (Test-Path $target -ErrorAction SilentlyContinue)) {
      $item = Get-Item $target -Force -ErrorAction SilentlyContinue
      if ($item -and -not $item.PSIsContainer) {
        $files += [PSCustomObject]@{
          Name = $item.Name
          Path = $item.FullName
          Accessed = $_.LastWriteTime.ToString("yyyy-MM-dd HH:mm")
          SizeMB = [math]::Round($item.Length / 1MB, 1)
          Extension = $item.Extension.ToLower()
        }
      }
    }
  } catch {}
}

$files ${extFilter} | Select-Object -First ${count}`;

  const result = await runPowerShell(command, { timeout: 20000 });

  if (!result.success) {
    throw new Error(`Failed to get recent files: ${result.error}`);
  }

  const rawFiles = Array.isArray(result.data) ? result.data : result.data ? [result.data] : [];

  const files: RecentFile[] = rawFiles.map((f: Record<string, unknown>) => ({
    name: String(f.Name || ""),
    path: String(f.Path || ""),
    accessed: String(f.Accessed || ""),
    sizeMB: Number(f.SizeMB) || 0,
    extension: String(f.Extension || ""),
  }));

  // Group by extension
  const extMap = new Map<string, number>();
  for (const f of files) {
    const ext = f.extension || "no-ext";
    extMap.set(ext, (extMap.get(ext) || 0) + 1);
  }
  const topExts = [...extMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);

  // Build recommendations
  const recommendations: string[] = [];

  if (files.length === 0) {
    recommendations.push("No recent files found. Recent items history may be disabled or cleared.");
  } else {
    recommendations.push(
      `Most common file types recently: ${topExts.map(([ext, n]) => ext + " (" + n + ")").join(", ")}`
    );
  }

  // Check for files in temp/downloads that might need cleanup
  const tempFiles = files.filter((f) => f.path.toLowerCase().includes("\\temp\\") || f.path.toLowerCase().includes("\\tmp\\"));
  if (tempFiles.length > 3) {
    recommendations.push(
      `${tempFiles.length} recently accessed files are in temp directories. Consider moving important ones elsewhere.`
    );
  }

  if (recommendations.length === 0) {
    recommendations.push("Recent files list looks normal.");
  }

  return {
    files,
    totalCount: files.length,
    summary: [
      `Recent Files: ${files.length} tracked${extension ? ` (filtered: ${extension})` : ""}`,
      "",
      ...files.slice(0, 15).map((f) => {
        const size = f.sizeMB > 0 ? ` [${f.sizeMB}MB]` : "";
        return `  - ${f.name}${size} — ${f.accessed}`;
      }),
      files.length > 15 ? `  ... and ${files.length - 15} more` : "",
    ].filter(Boolean).join("\n"),
    recommendations,
  };
}
