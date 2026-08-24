import { runPowerShell } from "../powershell.js";

interface ShareInfo {
  name: string;
  path: string;
  description: string;
  type: string;
  permissions: string;
  currentUsers: number;
}

interface OpenSharesResult {
  shares: ShareInfo[];
  totalCount: number;
  nonDefaultCount: number;
  summary: string;
  recommendations: string[];
}

// Default Windows shares (admin shares)
const DEFAULT_SHARES = new Set(["ADMIN$", "C$", "D$", "E$", "IPC$", "print$"]);

export async function openShares(): Promise<OpenSharesResult> {
  const command = `Get-SmbShare -ErrorAction SilentlyContinue | ForEach-Object {
  $access = Get-SmbShareAccess -Name $_.Name -ErrorAction SilentlyContinue
  $sessions = (Get-SmbSession -ErrorAction SilentlyContinue | Where-Object { $_.NumOpens -gt 0 }).Count
  $permissions = ($access | ForEach-Object { "$($_.AccountName):$($_.AccessRight)" }) -join "; "

  [PSCustomObject]@{
    Name = $_.Name
    Path = $_.Path
    Description = if($_.Description) { $_.Description } else { "" }
    Type = switch($_.ShareType) { 0 { "Disk" }; 1 { "Printer" }; 2 { "Device" }; default { "IPC" } }
    Permissions = $permissions
    CurrentUsers = $_.CurrentUsers
  }
}`;

  const result = await runPowerShell(command, { timeout: 15000 });

  if (!result.success) {
    throw new Error(`Failed to get SMB shares: ${result.error}`);
  }

  const rawShares = Array.isArray(result.data) ? result.data : result.data ? [result.data] : [];

  const shares: ShareInfo[] = rawShares.map((s: Record<string, unknown>) => ({
    name: String(s.Name || ""),
    path: String(s.Path || ""),
    description: String(s.Description || ""),
    type: String(s.Type || "Disk"),
    permissions: String(s.Permissions || ""),
    currentUsers: Number(s.CurrentUsers) || 0,
  }));

  const nonDefaultCount = shares.filter((s) => !DEFAULT_SHARES.has(s.name)).length;

  // Build recommendations
  const recommendations: string[] = [];

  // Check for shares with Everyone access
  const everyoneShares = shares.filter(
    (s) => s.permissions.toLowerCase().includes("everyone") && !DEFAULT_SHARES.has(s.name)
  );
  if (everyoneShares.length > 0) {
    recommendations.push(
      `⚠️ ${everyoneShares.length} share(s) accessible by Everyone: ${everyoneShares.map((s) => s.name).join(", ")}. Consider restricting access.`
    );
  }

  // Check for non-default shares
  const customShares = shares.filter((s) => !DEFAULT_SHARES.has(s.name));
  if (customShares.length > 0) {
    recommendations.push(
      `${customShares.length} custom share(s) exposed on the network. Ensure these are intentional.`
    );
  }

  // Check for admin shares (normal but worth noting)
  const adminShares = shares.filter((s) => DEFAULT_SHARES.has(s.name));
  if (adminShares.length > 0) {
    recommendations.push(
      `${adminShares.length} default admin share(s) present (C$, ADMIN$, etc.) — this is normal but can be disabled for hardening.`
    );
  }

  const activeUsers = shares.reduce((sum, s) => sum + s.currentUsers, 0);
  if (activeUsers > 0) {
    recommendations.push(`${activeUsers} active connection(s) to shares right now.`);
  }

  if (recommendations.length === 0) {
    recommendations.push("No SMB shares exposed beyond Windows defaults.");
  }

  // Build summary
  const summaryLines = [
    `SMB Shares: ${shares.length} total (${nonDefaultCount} custom, ${shares.length - nonDefaultCount} default)`,
    "",
    ...shares.map((s) => {
      const isDefault = DEFAULT_SHARES.has(s.name) ? " [default]" : "";
      const users = s.currentUsers > 0 ? ` (${s.currentUsers} connected)` : "";
      return `  - ${s.name}${isDefault} → ${s.path || "N/A"}${users}`;
    }),
  ];

  return {
    shares,
    totalCount: shares.length,
    nonDefaultCount,
    summary: summaryLines.join("\n"),
    recommendations,
  };
}
