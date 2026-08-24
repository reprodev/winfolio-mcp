import { runPowerShell } from "../powershell.js";

interface LargeFile {
  path: string;
  name: string;
  sizeMB: number;
  modified: string;
  extension: string;
}

interface LargeFilesResult {
  files: LargeFile[];
  totalSizeGB: number;
  summary: string;
  recommendations: string[];
}

export async function largeFiles(params?: {
  path?: string;
  minSizeMB?: number;
  count?: number;
}): Promise<LargeFilesResult> {
  const { path: scanPath, minSizeMB = 100, count = 20 } = params || {};

  const targetPath = scanPath || "$env:USERPROFILE";

  const command = `Get-ChildItem -Path ${targetPath} -Recurse -File -Force -ErrorAction SilentlyContinue |
  Where-Object { $_.Length -gt ${minSizeMB * 1024 * 1024} } |
  Sort-Object Length -Descending |
  Select-Object -First ${count} |
  ForEach-Object {
    [PSCustomObject]@{
      Path = $_.FullName
      Name = $_.Name
      SizeMB = [math]::Round($_.Length / 1MB, 1)
      Modified = $_.LastWriteTime.ToString("yyyy-MM-dd")
      Extension = $_.Extension.ToLower()
    }
  }`;

  const result = await runPowerShell(command, { timeout: 60000 });

  if (!result.success) {
    throw new Error(`Failed to scan for large files: ${result.error}`);
  }

  const rawFiles = Array.isArray(result.data) ? result.data : result.data ? [result.data] : [];

  const files: LargeFile[] = rawFiles.map((f: Record<string, unknown>) => ({
    path: String(f.Path || ""),
    name: String(f.Name || ""),
    sizeMB: Number(f.SizeMB) || 0,
    modified: String(f.Modified || ""),
    extension: String(f.Extension || ""),
  }));

  const totalSizeGB = files.reduce((sum, f) => sum + f.sizeMB, 0) / 1024;

  // Categorize files
  const categories: Record<string, LargeFile[]> = {};
  for (const file of files) {
    const ext = file.extension || "no-ext";
    if (!categories[ext]) categories[ext] = [];
    categories[ext].push(file);
  }

  // Build recommendations
  const recommendations: string[] = [];

  // Common patterns for safe cleanup
  const safeToDelete = [".tmp", ".log", ".bak", ".old", ".dmp"];
  const mediaFiles = [".iso", ".img", ".vhd", ".vhdx", ".vmdk"];
  const archives = [".zip", ".rar", ".7z", ".tar", ".gz"];

  const tempFiles = files.filter((f) => safeToDelete.includes(f.extension));
  if (tempFiles.length > 0) {
    const tempSize = tempFiles.reduce((s, f) => s + f.sizeMB, 0);
    recommendations.push(
      `${tempFiles.length} temp/log/backup file(s) using ${(tempSize / 1024).toFixed(1)}GB — likely safe to delete: ${tempFiles.slice(0, 3).map((f) => f.name).join(", ")}`
    );
  }

  const isoFiles = files.filter((f) => mediaFiles.includes(f.extension));
  if (isoFiles.length > 0) {
    const isoSize = isoFiles.reduce((s, f) => s + f.sizeMB, 0);
    recommendations.push(
      `${isoFiles.length} disk image(s) using ${(isoSize / 1024).toFixed(1)}GB. Delete if no longer needed.`
    );
  }

  const archiveFiles = files.filter((f) => archives.includes(f.extension));
  if (archiveFiles.length > 0) {
    recommendations.push(
      `${archiveFiles.length} archive file(s) found. If already extracted, the archives can be deleted.`
    );
  }

  // Check for files in Downloads
  const downloads = files.filter((f) => f.path.toLowerCase().includes("downloads"));
  if (downloads.length > 0) {
    const dlSize = downloads.reduce((s, f) => s + f.sizeMB, 0);
    recommendations.push(
      `${downloads.length} large file(s) in Downloads (${(dlSize / 1024).toFixed(1)}GB). Review and clean up old downloads.`
    );
  }

  if (recommendations.length === 0) {
    recommendations.push(`Found ${files.length} file(s) over ${minSizeMB}MB. Review for potential cleanup.`);
  }

  // Build summary
  const summaryLines = [
    `Large Files (>${minSizeMB}MB): ${files.length} found | ${totalSizeGB.toFixed(1)}GB total`,
    "",
    ...files.slice(0, 15).map((f) => {
      const size = f.sizeMB > 1024 ? `${(f.sizeMB / 1024).toFixed(1)}GB` : `${f.sizeMB}MB`;
      return `  - ${f.name} [${size}] — ${f.modified}`;
    }),
  ];

  if (files.length > 15) {
    summaryLines.push(`  ... and ${files.length - 15} more`);
  }

  return {
    files,
    totalSizeGB,
    summary: summaryLines.join("\n"),
    recommendations,
  };
}
