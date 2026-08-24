import { runPowerShell } from "../powershell.js";

interface GitRepo {
  path: string;
  branch: string;
  uncommitted: number;
  untracked: number;
  ahead: number;
  behind: number;
  stashes: number;
  lastCommit: string;
  status: "clean" | "dirty" | "unpushed" | "behind";
}

interface GitReposResult {
  repos: GitRepo[];
  totalFound: number;
  dirtyCount: number;
  unpushedCount: number;
  summary: string;
  recommendations: string[];
}

export async function gitRepos(params?: {
  scanPath?: string;
  maxDepth?: number;
}): Promise<GitReposResult> {
  const { scanPath, maxDepth = 3 } = params || {};

  // Default scan paths: common dev directories
  const defaultPaths = scanPath
    ? `"${scanPath}"`
    : `"$env:USERPROFILE\\source", "$env:USERPROFILE\\repos", "$env:USERPROFILE\\projects", "$env:USERPROFILE\\dev", "$env:USERPROFILE\\Documents\\GitHub", "$env:USERPROFILE\\Desktop"`;

  const command = `$repos = @()
$scanPaths = @(${defaultPaths})

foreach ($basePath in $scanPaths) {
  if (-not (Test-Path $basePath -ErrorAction SilentlyContinue)) { continue }

  # Find .git directories up to max depth
  Get-ChildItem -Path $basePath -Directory -Recurse -Depth ${maxDepth} -Filter ".git" -Force -ErrorAction SilentlyContinue | ForEach-Object {
    $repoPath = $_.Parent.FullName
    Push-Location $repoPath

    try {
      $branch = git rev-parse --abbrev-ref HEAD 2>$null
      $statusOutput = git status --porcelain 2>$null
      $uncommitted = ($statusOutput | Where-Object { $_ -match "^.M|^.D|^A|^R|^C" }).Count
      $untracked = ($statusOutput | Where-Object { $_ -match "^\\?\\?" }).Count
      $stashes = [int](git stash list 2>$null | Measure-Object).Count

      # Check ahead/behind
      $ahead = 0
      $behind = 0
      $tracking = git rev-parse --abbrev-ref "@{upstream}" 2>$null
      if ($tracking) {
        $counts = git rev-list --left-right --count "HEAD...$tracking" 2>$null
        if ($counts -match "(\\d+)\\s+(\\d+)") {
          $ahead = [int]$Matches[1]
          $behind = [int]$Matches[2]
        }
      }

      $lastCommit = git log -1 --format="%cr" 2>$null

      $status = "clean"
      if ($uncommitted -gt 0 -or $untracked -gt 0) { $status = "dirty" }
      elseif ($ahead -gt 0) { $status = "unpushed" }
      elseif ($behind -gt 0) { $status = "behind" }

      $repos += [PSCustomObject]@{
        Path = $repoPath
        Branch = $branch
        Uncommitted = $uncommitted
        Untracked = $untracked
        Ahead = $ahead
        Behind = $behind
        Stashes = $stashes
        LastCommit = $lastCommit
        Status = $status
      }
    } catch {} finally {
      Pop-Location
    }
  }
}

$repos | Sort-Object @{Expression={$_.Status -eq "dirty"}; Descending=$true}, @{Expression={$_.Status -eq "unpushed"}; Descending=$true}, Path | Select-Object -First 30`;

  const result = await runPowerShell(command, { timeout: 60000 });

  if (!result.success) {
    throw new Error(`Failed to scan git repos: ${result.error}`);
  }

  const rawRepos = Array.isArray(result.data) ? result.data : result.data ? [result.data] : [];

  const repos: GitRepo[] = rawRepos.map((r: Record<string, unknown>) => ({
    path: String(r.Path || ""),
    branch: String(r.Branch || "unknown"),
    uncommitted: Number(r.Uncommitted) || 0,
    untracked: Number(r.Untracked) || 0,
    ahead: Number(r.Ahead) || 0,
    behind: Number(r.Behind) || 0,
    stashes: Number(r.Stashes) || 0,
    lastCommit: String(r.LastCommit || "unknown"),
    status: String(r.Status || "clean") as GitRepo["status"],
  }));

  const dirtyCount = repos.filter((r) => r.status === "dirty").length;
  const unpushedCount = repos.filter((r) => r.status === "unpushed" || r.ahead > 0).length;

  // Build recommendations
  const recommendations: string[] = [];

  if (dirtyCount > 0) {
    const dirtyRepos = repos.filter((r) => r.status === "dirty").slice(0, 3);
    recommendations.push(
      `⚠️ ${dirtyCount} repo(s) have uncommitted changes: ${dirtyRepos.map((r) => r.path.split("\\").pop()).join(", ")}${dirtyCount > 3 ? "..." : ""}`
    );
  }

  if (unpushedCount > 0) {
    const unpushed = repos.filter((r) => r.ahead > 0).slice(0, 3);
    recommendations.push(
      `${unpushedCount} repo(s) have unpushed commits: ${unpushed.map((r) => `${r.path.split("\\").pop()} (+${r.ahead})`).join(", ")}`
    );
  }

  const behindRepos = repos.filter((r) => r.behind > 0);
  if (behindRepos.length > 0) {
    recommendations.push(
      `${behindRepos.length} repo(s) are behind upstream. Run 'git pull' to sync.`
    );
  }

  const stashRepos = repos.filter((r) => r.stashes > 3);
  if (stashRepos.length > 0) {
    recommendations.push(
      `${stashRepos.length} repo(s) have many stashes. Consider cleaning up old stashes with 'git stash drop'.`
    );
  }

  if (recommendations.length === 0) {
    recommendations.push("All git repos are clean and in sync. No issues detected.");
  }

  // Build summary
  const summaryLines = [
    `Git Repos: ${repos.length} found | ${dirtyCount} dirty | ${unpushedCount} unpushed`,
    "",
    ...repos.slice(0, 15).map((r) => {
      const icon = r.status === "dirty" ? "⚠️" : r.status === "unpushed" ? "↑" : r.status === "behind" ? "↓" : "✓";
      const name = r.path.split("\\").pop() || r.path;
      const details = [];
      if (r.uncommitted > 0) details.push(`${r.uncommitted} modified`);
      if (r.untracked > 0) details.push(`${r.untracked} untracked`);
      if (r.ahead > 0) details.push(`+${r.ahead} ahead`);
      if (r.behind > 0) details.push(`-${r.behind} behind`);
      return `  ${icon} ${name} (${r.branch}) — ${details.length > 0 ? details.join(", ") : "clean"} [${r.lastCommit}]`;
    }),
  ];

  if (repos.length > 15) {
    summaryLines.push(`  ... and ${repos.length - 15} more`);
  }

  return {
    repos,
    totalFound: repos.length,
    dirtyCount,
    unpushedCount,
    summary: summaryLines.join("\n"),
    recommendations,
  };
}
