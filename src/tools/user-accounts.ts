import { runPowerShell } from "../powershell.js";

interface UserAccount {
  name: string;
  fullName: string;
  enabled: boolean;
  isAdmin: boolean;
  lastLogon: string;
  passwordAge: number | null;
  passwordExpires: boolean;
  source: string;
}

interface UserAccountsResult {
  accounts: UserAccount[];
  adminCount: number;
  disabledCount: number;
  summary: string;
  recommendations: string[];
}

export async function userAccounts(): Promise<UserAccountsResult> {
  const command = `$adminGroup = (Get-LocalGroupMember -Group "Administrators" -ErrorAction SilentlyContinue).Name | ForEach-Object { $_.Split("\\")[-1] }

Get-LocalUser -ErrorAction SilentlyContinue | ForEach-Object {
  $passAge = $null
  if ($_.PasswordLastSet) {
    $passAge = [math]::Floor(((Get-Date) - $_.PasswordLastSet).TotalDays)
  }

  $lastLogon = "Never"
  if ($_.LastLogon -and $_.LastLogon.Year -gt 2000) {
    $lastLogon = $_.LastLogon.ToString("yyyy-MM-dd HH:mm")
  }

  [PSCustomObject]@{
    Name = $_.Name
    FullName = if($_.FullName) { $_.FullName } else { "" }
    Enabled = $_.Enabled
    IsAdmin = ($adminGroup -contains $_.Name)
    LastLogon = $lastLogon
    PasswordAge = $passAge
    PasswordExpires = $_.PasswordExpires
    Source = if($_.PrincipalSource) { $_.PrincipalSource.ToString() } else { "Local" }
  }
}`;

  const result = await runPowerShell(command, { timeout: 15000 });

  if (!result.success) {
    throw new Error(`Failed to get user accounts: ${result.error}`);
  }

  const rawAccounts = Array.isArray(result.data) ? result.data : result.data ? [result.data] : [];

  const accounts: UserAccount[] = rawAccounts.map((a: Record<string, unknown>) => ({
    name: String(a.Name || ""),
    fullName: String(a.FullName || ""),
    enabled: Boolean(a.Enabled),
    isAdmin: Boolean(a.IsAdmin),
    lastLogon: String(a.LastLogon || "Never"),
    passwordAge: a.PasswordAge != null ? Number(a.PasswordAge) : null,
    passwordExpires: Boolean(a.PasswordExpires),
    source: String(a.Source || "Local"),
  }));

  const adminCount = accounts.filter((a) => a.isAdmin).length;
  const disabledCount = accounts.filter((a) => !a.enabled).length;

  // Build recommendations
  const recommendations: string[] = [];

  if (adminCount > 2) {
    const adminNames = accounts.filter((a) => a.isAdmin).map((a) => a.name);
    recommendations.push(
      `⚠️ ${adminCount} accounts have Administrator privileges: ${adminNames.join(", ")}. Minimize admin accounts for security.`
    );
  }

  // Check for old passwords
  const oldPasswords = accounts.filter(
    (a) => a.enabled && a.passwordAge !== null && a.passwordAge > 90
  );
  if (oldPasswords.length > 0) {
    recommendations.push(
      `${oldPasswords.length} account(s) have passwords older than 90 days: ${oldPasswords.map((a) => `${a.name} (${a.passwordAge}d)`).join(", ")}`
    );
  }

  // Check for accounts that never expire
  const neverExpire = accounts.filter((a) => a.enabled && !a.passwordExpires);
  if (neverExpire.length > 2) {
    recommendations.push(
      `${neverExpire.length} account(s) have non-expiring passwords. Consider enabling password expiration for security.`
    );
  }

  // Check for enabled accounts that haven't logged in
  const staleAccounts = accounts.filter((a) => a.enabled && a.lastLogon === "Never");
  if (staleAccounts.length > 0) {
    recommendations.push(
      `${staleAccounts.length} enabled account(s) have never logged in: ${staleAccounts.map((a) => a.name).join(", ")}. Consider disabling if unused.`
    );
  }

  // Check for enabled built-in admin
  const builtinAdmin = accounts.find(
    (a) => a.name.toLowerCase() === "administrator" && a.enabled
  );
  if (builtinAdmin) {
    recommendations.push(
      "Built-in Administrator account is enabled. Consider disabling it and using a named admin account for better audit trails."
    );
  }

  if (recommendations.length === 0) {
    recommendations.push("User account configuration looks secure. No issues detected.");
  }

  // Build summary
  const summaryLines = [
    `Local Accounts: ${accounts.length} total | ${adminCount} admin | ${disabledCount} disabled`,
    "",
    ...accounts.map((a) => {
      const flags = [];
      if (a.isAdmin) flags.push("ADMIN");
      if (!a.enabled) flags.push("disabled");
      const flagStr = flags.length > 0 ? ` [${flags.join(", ")}]` : "";
      return `  - ${a.name}${a.fullName ? ` (${a.fullName})` : ""}${flagStr} — Last logon: ${a.lastLogon}`;
    }),
  ];

  return {
    accounts,
    adminCount,
    disabledCount,
    summary: summaryLines.join("\n"),
    recommendations,
  };
}
