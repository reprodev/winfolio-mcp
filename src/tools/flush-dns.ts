import { runPowerShell } from "../powershell.js";

interface FlushDnsResult {
  flushed: boolean;
  entriesBefore: number;
  summary: string;
  recommendations: string[];
}

export async function flushDns(): Promise<FlushDnsResult> {
  // Get current DNS cache count before flush
  const countCommand = `(Get-DnsClientCache -ErrorAction SilentlyContinue | Measure-Object).Count`;
  const countResult = await runPowerShell(countCommand, { parseJson: false, timeout: 5000 });
  const entriesBefore = countResult.success ? parseInt(String(countResult.data).trim(), 10) || 0 : 0;

  // Flush DNS cache
  const flushCommand = `Clear-DnsClientCache -ErrorAction Stop; Write-Output "flushed"`;
  const flushResult = await runPowerShell(flushCommand, { parseJson: false });

  if (!flushResult.success) {
    throw new Error(`Failed to flush DNS cache: ${flushResult.error}`);
  }

  return {
    flushed: true,
    entriesBefore,
    summary: `✓ DNS cache flushed successfully (${entriesBefore} entries cleared)`,
    recommendations: [
      "DNS cache cleared. New DNS lookups will now query upstream DNS servers.",
      "If you're still having DNS issues, try 'ipconfig /registerdns' or check your DNS server settings.",
      "Common reason to flush: website recently changed servers, or local DNS poisoning issues.",
    ],
  };
}
