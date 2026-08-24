import { runPowerShell } from "../powershell.js";

interface HostsEntry {
  ip: string;
  hostname: string;
  isComment: boolean;
  suspicious: boolean;
  reason: string;
}

interface HostsFileResult {
  entries: HostsEntry[];
  activeCount: number;
  suspiciousCount: number;
  fileSize: number;
  summary: string;
  recommendations: string[];
}

// Known suspicious redirect patterns
const SUSPICIOUS_IPS = ["0.0.0.0", "127.0.0.1"];
const KNOWN_MALWARE_REDIRECTS = [
  "facebook.com", "google.com", "microsoft.com", "apple.com",
  "windowsupdate.com", "update.microsoft.com", "avg.com",
  "norton.com", "malwarebytes.com", "kaspersky.com",
];

export async function hostsFile(): Promise<HostsFileResult> {
  const command = `$hostsPath = "$env:SystemRoot\\System32\\drivers\\etc\\hosts"
$content = Get-Content $hostsPath -ErrorAction Stop
$fileSize = (Get-Item $hostsPath).Length

$entries = @()
foreach ($line in $content) {
  $trimmed = $line.Trim()
  if (-not $trimmed) { continue }

  $isComment = $trimmed.StartsWith("#")
  if ($isComment) { continue }

  # Parse: IP  hostname [#comment]
  $parts = $trimmed -split "\\s+" | Where-Object { $_ -and -not $_.StartsWith("#") }
  if ($parts.Count -ge 2) {
    $entries += [PSCustomObject]@{
      IP = $parts[0]
      Hostname = $parts[1]
    }
  }
}

[PSCustomObject]@{
  Entries = $entries
  FileSize = $fileSize
}`;

  const result = await runPowerShell(command, { timeout: 5000 });

  if (!result.success) {
    throw new Error(`Failed to read hosts file: ${result.error}`);
  }

  const data = result.data as Record<string, unknown>;
  const rawEntries = Array.isArray(data.Entries) ? data.Entries : data.Entries ? [data.Entries] : [];
  const fileSize = Number(data.FileSize) || 0;

  const entries: HostsEntry[] = rawEntries.map((e: Record<string, unknown>) => {
    const ip = String(e.IP || "");
    const hostname = String(e.Hostname || "");
    const isComment = false;

    // Check for suspicious entries
    let suspicious = false;
    let reason = "";

    // Legit services being blocked (potential malware behavior)
    const lowerHost = hostname.toLowerCase();
    if (KNOWN_MALWARE_REDIRECTS.some((m) => lowerHost.includes(m)) && SUSPICIOUS_IPS.includes(ip)) {
      suspicious = true;
      reason = "Legitimate service being blocked — possible malware or ad-blocker entry";
    }

    // Redirecting to an external IP (not localhost)
    if (!SUSPICIOUS_IPS.includes(ip) && ip !== "::1" && !ip.startsWith("192.168.") && !ip.startsWith("10.") && !ip.startsWith("172.")) {
      suspicious = true;
      reason = "Hostname redirected to external IP — possible hijack";
    }

    return { ip, hostname, isComment, suspicious, reason };
  });

  const activeCount = entries.length;
  const suspiciousCount = entries.filter((e) => e.suspicious).length;

  // Build recommendations
  const recommendations: string[] = [];

  if (suspiciousCount > 0) {
    const suspicious = entries.filter((e) => e.suspicious);
    for (const s of suspicious.slice(0, 5)) {
      recommendations.push(`⚠️ ${s.hostname} → ${s.ip}: ${s.reason}`);
    }
  }

  if (activeCount > 100) {
    recommendations.push(
      `${activeCount} entries in hosts file — this is very large. May be an ad-blocker hosts file or accumulated redirects.`
    );
  }

  if (fileSize > 1024 * 1024) {
    recommendations.push(
      `Hosts file is ${(fileSize / 1024).toFixed(0)}KB — large hosts files can slow DNS resolution.`
    );
  }

  if (activeCount === 0) {
    recommendations.push("Hosts file is clean — no custom entries beyond defaults.");
  }

  if (recommendations.length === 0) {
    recommendations.push("Hosts file looks normal. No suspicious entries detected.");
  }

  // Build summary
  const summaryLines = [
    `Hosts File: ${activeCount} active entries | ${suspiciousCount} suspicious | ${fileSize} bytes`,
    "",
  ];

  if (entries.length > 0) {
    summaryLines.push("Entries:");
    for (const e of entries.slice(0, 20)) {
      const flag = e.suspicious ? "⚠️" : "  ";
      summaryLines.push(`${flag} ${e.ip.padEnd(16)} ${e.hostname}`);
    }
    if (entries.length > 20) {
      summaryLines.push(`  ... and ${entries.length - 20} more`);
    }
  } else {
    summaryLines.push("  No custom entries (default hosts file).");
  }

  return {
    entries,
    activeCount,
    suspiciousCount,
    fileSize,
    summary: summaryLines.join("\n"),
    recommendations,
  };
}
