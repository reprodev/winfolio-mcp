import { runPowerShell } from "../powershell.js";

interface WindowsSearchResult {
  serviceRunning: boolean;
  indexStatus: string;
  itemsIndexed: number;
  indexSizeMB: number;
  indexLocations: string[];
  summary: string;
  recommendations: string[];
}

export async function windowsSearch(): Promise<WindowsSearchResult> {
  const command = `$service = Get-Service WSearch -ErrorAction SilentlyContinue

$indexStatus = "Unknown"
$itemsIndexed = 0
$indexSizeMB = 0
$locations = @()

if ($service -and $service.Status -eq 'Running') {
  # Get indexer status
  try {
    $searcher = New-Object -ComObject Microsoft.Search.Interop.CSearchManager -ErrorAction Stop
    $catalog = $searcher.GetCatalog("SystemIndex")
    $indexStatus = switch($catalog.GetCatalogStatus()) {
      0 { "Idle" }; 1 { "Paused" }; 2 { "Recovering" }; 3 { "Full Crawl" }
      4 { "Incremental Crawl" }; 6 { "Shutting Down" }; 7 { "Deleted" }
      8 { "Paused (Battery)" }; 9 { "Paused (User)" }; default { "Active" }
    }
    $itemsIndexed = $catalog.NumberOfItems()
  } catch {
    $indexStatus = "Running"
  }

  # Get index size from disk
  $indexPath = "$env:ProgramData\\Microsoft\\Search\\Data\\Applications\\Windows"
  if (Test-Path $indexPath) {
    $indexSizeMB = [math]::Round((Get-ChildItem -Path $indexPath -Recurse -Force -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum / 1MB, 1)
  }

  # Get indexed locations from registry
  try {
    $scopeKey = "HKLM:\\SOFTWARE\\Microsoft\\Windows Search\\CrawlScopeManager\\Windows\\SystemIndex\\DefaultRules"
    if (Test-Path $scopeKey) {
      $locations = (Get-ChildItem $scopeKey -ErrorAction SilentlyContinue | ForEach-Object {
        (Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue).URL
      }) | Where-Object { $_ } | Select-Object -First 10
    }
  } catch {}
}

[PSCustomObject]@{
  ServiceRunning = ($service.Status -eq 'Running')
  IndexStatus = $indexStatus
  ItemsIndexed = $itemsIndexed
  IndexSizeMB = $indexSizeMB
  Locations = if($locations) { $locations } else { @() }
}`;

  const result = await runPowerShell(command, { timeout: 15000 });
  if (!result.success) throw new Error(`Failed to get Windows Search status: ${result.error}`);

  const data = result.data as Record<string, unknown>;
  const rawLocations = Array.isArray(data.Locations) ? data.Locations.map(String) : data.Locations ? [String(data.Locations)] : [];

  const info: WindowsSearchResult = {
    serviceRunning: Boolean(data.ServiceRunning),
    indexStatus: String(data.IndexStatus || "Unknown"),
    itemsIndexed: Number(data.ItemsIndexed) || 0,
    indexSizeMB: Number(data.IndexSizeMB) || 0,
    indexLocations: rawLocations,
    summary: "",
    recommendations: [],
  };

  const recommendations: string[] = [];

  if (!info.serviceRunning) {
    recommendations.push("⚠️ Windows Search service is stopped. File search in Explorer and Start menu will be slow. Start with: Start-Service WSearch");
  }

  if (info.indexSizeMB > 5000) {
    recommendations.push(`Search index is ${(info.indexSizeMB / 1024).toFixed(1)}GB — quite large. Consider rebuilding: Settings > Search > Searching Windows > Advanced Indexer Options > Rebuild.`);
  }

  if (info.indexStatus === "Paused" || info.indexStatus === "Paused (Battery)") {
    recommendations.push("Search indexer is paused. Indexing will resume when conditions change (e.g., plugged in, idle).");
  }

  if (info.itemsIndexed === 0 && info.serviceRunning) {
    recommendations.push("Index appears empty. It may be rebuilding. Wait or check indexing settings.");
  }

  if (recommendations.length === 0) {
    recommendations.push("Windows Search is running normally.");
  }

  info.recommendations = recommendations;
  info.summary = [
    `Windows Search: ${info.serviceRunning ? "Running" : "Stopped"} | Status: ${info.indexStatus}`,
    `  Items indexed: ${info.itemsIndexed.toLocaleString()}`,
    `  Index size: ${info.indexSizeMB > 1024 ? (info.indexSizeMB / 1024).toFixed(1) + "GB" : info.indexSizeMB + "MB"}`,
    info.indexLocations.length > 0 ? `  Indexed locations: ${info.indexLocations.length}` : "",
  ].filter(Boolean).join("\n");

  return info;
}
