import { runPowerShell } from "../powershell.js";

interface ClipboardEntry {
  content: string;
  type: string;
  timestamp: string;
}

interface ClipboardHistoryResult {
  enabled: boolean;
  entries: ClipboardEntry[];
  currentContent: string | null;
  summary: string;
  recommendations: string[];
}

export async function clipboardHistory(): Promise<ClipboardHistoryResult> {
  // Check if clipboard history is enabled and get entries
  const command = `# Check if clipboard history is enabled
$clipEnabled = (Get-ItemProperty "HKCU:\\SOFTWARE\\Microsoft\\Clipboard" -Name EnableClipboardHistory -ErrorAction SilentlyContinue).EnableClipboardHistory

# Get current clipboard content (text only)
$current = $null
try {
  Add-Type -AssemblyName System.Windows.Forms
  if ([System.Windows.Forms.Clipboard]::ContainsText()) {
    $text = [System.Windows.Forms.Clipboard]::GetText()
    if ($text.Length -gt 200) {
      $current = $text.Substring(0, 200) + "..."
    } else {
      $current = $text
    }
  } elseif ([System.Windows.Forms.Clipboard]::ContainsImage()) {
    $current = "[Image on clipboard]"
  } elseif ([System.Windows.Forms.Clipboard]::ContainsFileDropList()) {
    $files = [System.Windows.Forms.Clipboard]::GetFileDropList()
    $current = "[Files: " + ($files | Select-Object -First 3) -join ", " + "]"
  }
} catch {}

# Try to access clipboard history via UWP API (Windows 10 1809+)
$entries = @()
try {
  $null = [Windows.ApplicationModel.DataTransfer.Clipboard, Windows.ApplicationModel.DataTransfer, ContentType=WindowsRuntime]
  $historyResult = [Windows.ApplicationModel.DataTransfer.Clipboard]::GetHistoryItemsAsync().GetAwaiter().GetResult()
  if ($historyResult.Status -eq 0) {
    $items = $historyResult.Items
    $i = 0
    foreach ($item in $items) {
      if ($i -ge 10) { break }
      $content = ""
      $type = "unknown"
      try {
        $dp = $item.Content
        if ($dp.Contains("Text")) {
          $content = $dp.GetTextAsync().GetAwaiter().GetResult()
          if ($content.Length -gt 100) { $content = $content.Substring(0, 100) + "..." }
          $type = "text"
        } elseif ($dp.Contains("Bitmap")) {
          $content = "[Image]"
          $type = "image"
        }
      } catch {}
      if ($content) {
        $entries += [PSCustomObject]@{
          Content = $content
          Type = $type
          Timestamp = $item.Timestamp.ToString("yyyy-MM-dd HH:mm:ss")
        }
      }
      $i++
    }
  }
} catch {}

[PSCustomObject]@{
  Enabled = ($clipEnabled -eq 1)
  Current = $current
  Entries = $entries
}`;

  const result = await runPowerShell(command, { timeout: 10000 });

  if (!result.success) {
    throw new Error(`Failed to get clipboard history: ${result.error}`);
  }

  const data = result.data as Record<string, unknown>;
  const enabled = Boolean(data.Enabled);
  const currentContent = data.Current ? String(data.Current) : null;

  const rawEntries = Array.isArray(data.Entries) ? data.Entries : data.Entries ? [data.Entries] : [];
  const entries: ClipboardEntry[] = rawEntries.map((e: Record<string, unknown>) => ({
    content: String(e.Content || ""),
    type: String(e.Type || "text"),
    timestamp: String(e.Timestamp || ""),
  }));

  // Build recommendations
  const recommendations: string[] = [];

  if (!enabled) {
    recommendations.push(
      "Clipboard history is disabled. Enable it: Settings > System > Clipboard > Clipboard history. Or press Win+V."
    );
  } else {
    recommendations.push("Clipboard history is enabled. Press Win+V to access past clips.");
  }

  if (entries.length === 0 && enabled) {
    recommendations.push("No clipboard history entries available. Items appear after you copy content (requires UWP API access).");
  }

  if (currentContent && currentContent.length > 100) {
    recommendations.push("Current clipboard contains a large text block. Be careful pasting into unexpected fields.");
  }

  // Build summary
  const summaryLines = [
    `Clipboard History: ${enabled ? "Enabled" : "Disabled"}`,
    currentContent ? `Current: ${currentContent}` : "Current: [Empty]",
  ];

  if (entries.length > 0) {
    summaryLines.push("", "Recent history:");
    for (const e of entries.slice(0, 8)) {
      summaryLines.push(`  - [${e.type}] ${e.content} (${e.timestamp})`);
    }
  }

  return {
    enabled,
    entries,
    currentContent,
    summary: summaryLines.join("\n"),
    recommendations,
  };
}
