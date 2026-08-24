import { runPowerShell } from "../powershell.js";

interface CertInfo {
  subject: string;
  issuer: string;
  expiry: string;
  daysUntilExpiry: number;
  thumbprint: string;
  store: string;
  status: "valid" | "expiring" | "expired" | "untrusted";
}

interface CertificateStoreResult {
  certs: CertInfo[];
  expiringCount: number;
  expiredCount: number;
  selfSignedCount: number;
  summary: string;
  recommendations: string[];
}

export async function certificateStore(params?: {
  store?: "my" | "root" | "ca" | "all";
  expiringDays?: number;
}): Promise<CertificateStoreResult> {
  const { store = "my", expiringDays = 30 } = params || {};

  // Build store paths to check
  const storePaths: string[] = [];
  switch (store) {
    case "my":
      storePaths.push("Cert:\\LocalMachine\\My", "Cert:\\CurrentUser\\My");
      break;
    case "root":
      storePaths.push("Cert:\\LocalMachine\\Root", "Cert:\\CurrentUser\\Root");
      break;
    case "ca":
      storePaths.push("Cert:\\LocalMachine\\CA");
      break;
    case "all":
      storePaths.push("Cert:\\LocalMachine\\My", "Cert:\\CurrentUser\\My", "Cert:\\LocalMachine\\Root");
      break;
  }

  const storePathsStr = storePaths.map((p) => `"${p}"`).join(", ");

  const command = `$certs = @()
$now = Get-Date
$expiryThreshold = $now.AddDays(${expiringDays})

foreach ($storePath in @(${storePathsStr})) {
  Get-ChildItem -Path $storePath -ErrorAction SilentlyContinue | ForEach-Object {
    $daysLeft = [math]::Floor(($_.NotAfter - $now).TotalDays)
    $status = "valid"
    if ($_.NotAfter -lt $now) { $status = "expired" }
    elseif ($_.NotAfter -lt $expiryThreshold) { $status = "expiring" }

    $isSelfSigned = $_.Subject -eq $_.Issuer

    $certs += [PSCustomObject]@{
      Subject = $_.Subject
      Issuer = $_.Issuer
      Expiry = $_.NotAfter.ToString("yyyy-MM-dd")
      DaysUntilExpiry = $daysLeft
      Thumbprint = $_.Thumbprint
      Store = $storePath
      Status = $status
      SelfSigned = $isSelfSigned
    }
  }
}

# Sort: expired and expiring first, then by days until expiry
$certs | Sort-Object @{Expression={$_.Status -eq "expired"}; Descending=$true}, @{Expression={$_.Status -eq "expiring"}; Descending=$true}, DaysUntilExpiry | Select-Object -First 30`;

  const result = await runPowerShell(command, { timeout: 20000 });

  if (!result.success) {
    throw new Error(`Failed to read certificate store: ${result.error}`);
  }

  const rawCerts = Array.isArray(result.data) ? result.data : result.data ? [result.data] : [];

  const certs: CertInfo[] = rawCerts.map((c: Record<string, unknown>) => ({
    subject: String(c.Subject || "").replace(/^CN=/, ""),
    issuer: String(c.Issuer || "").replace(/^CN=/, ""),
    expiry: String(c.Expiry || ""),
    daysUntilExpiry: Number(c.DaysUntilExpiry) || 0,
    thumbprint: String(c.Thumbprint || ""),
    store: String(c.Store || ""),
    status: String(c.Status || "valid") as CertInfo["status"],
  }));

  const expiringCount = certs.filter((c) => c.status === "expiring").length;
  const expiredCount = certs.filter((c) => c.status === "expired").length;
  const selfSignedCount = rawCerts.filter((c: Record<string, unknown>) => Boolean(c.SelfSigned)).length;

  // Build recommendations
  const recommendations: string[] = [];

  if (expiredCount > 0) {
    const expiredCerts = certs.filter((c) => c.status === "expired").slice(0, 3);
    recommendations.push(
      `🔴 ${expiredCount} expired certificate(s): ${expiredCerts.map((c) => c.subject).join(", ")}. Remove or renew these.`
    );
  }

  if (expiringCount > 0) {
    const expiringCerts = certs.filter((c) => c.status === "expiring").slice(0, 3);
    recommendations.push(
      `⚠️ ${expiringCount} certificate(s) expiring within ${expiringDays} days: ${expiringCerts.map((c) => `${c.subject} (${c.daysUntilExpiry}d)`).join(", ")}`
    );
  }

  if (selfSignedCount > 3) {
    recommendations.push(
      `${selfSignedCount} self-signed certificates found. This is normal for development but review for production use.`
    );
  }

  if (recommendations.length === 0) {
    recommendations.push(`All certificates valid. No expirations within ${expiringDays} days.`);
  }

  // Build summary
  const summaryLines = [
    `Certificate Store (${store}): ${certs.length} certificate(s)`,
    `  Expired: ${expiredCount} | Expiring (${expiringDays}d): ${expiringCount} | Self-signed: ${selfSignedCount}`,
    "",
    ...certs.slice(0, 15).map((c) => {
      const icon = c.status === "expired" ? "🔴" : c.status === "expiring" ? "⚠️" : "✓";
      return `  ${icon} ${c.subject} — expires ${c.expiry} (${c.daysUntilExpiry}d) [${c.issuer}]`;
    }),
  ];

  if (certs.length > 15) {
    summaryLines.push(`  ... and ${certs.length - 15} more`);
  }

  return {
    certs,
    expiringCount,
    expiredCount,
    selfSignedCount,
    summary: summaryLines.join("\n"),
    recommendations,
  };
}
