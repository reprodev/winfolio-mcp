import { runPowerShell } from "../powershell.js";

interface ScheduledTask {
  name: string;
  path: string;
  state: string;
  lastRun: string;
  lastResult: string;
  nextRun: string;
  author: string;
}

interface ScheduledTasksResult {
  tasks: ScheduledTask[];
  totalCount: number;
  failedCount: number;
  summary: string;
  recommendations: string[];
}

export async function scheduledTasks(params?: {
  filter?: "failed" | "running" | "disabled" | "all";
  search?: string;
}): Promise<ScheduledTasksResult> {
  const { filter = "all", search } = params || {};

  // Build filter condition
  let stateFilter = "";
  switch (filter) {
    case "failed":
      stateFilter = `| Where-Object { $_.LastTaskResult -ne 0 -and $_.LastRunTime -gt (Get-Date).AddDays(-7) }`;
      break;
    case "running":
      stateFilter = `| Where-Object { $_.State -eq 'Running' }`;
      break;
    case "disabled":
      stateFilter = `| Where-Object { $_.State -eq 'Disabled' }`;
      break;
    default:
      stateFilter = "";
  }

  const searchFilter = search
    ? `| Where-Object { $_.TaskName -like "*${search}*" -or $_.TaskPath -like "*${search}*" }`
    : "";

  const command = `Get-ScheduledTask | Where-Object { $_.TaskPath -notlike '\\Microsoft\\Windows\\*' } ${stateFilter} ${searchFilter} | ForEach-Object {
  $info = $_ | Get-ScheduledTaskInfo -ErrorAction SilentlyContinue
  [PSCustomObject]@{
    Name = $_.TaskName
    Path = $_.TaskPath
    State = $_.State.ToString()
    LastRun = if($info.LastRunTime -and $info.LastRunTime.Year -gt 1999) { $info.LastRunTime.ToString("yyyy-MM-dd HH:mm") } else { "Never" }
    LastResult = if($info) { "0x{0:X}" -f $info.LastTaskResult } else { "Unknown" }
    NextRun = if($info.NextRunTime -and $info.NextRunTime.Year -gt 1999) { $info.NextRunTime.ToString("yyyy-MM-dd HH:mm") } else { "Not scheduled" }
    Author = if($_.Author) { $_.Author } else { "" }
  }
} | Select-Object -First 50`;

  // Also get count of failed tasks (non-zero exit in last 7 days)
  const failedCountCommand = `(Get-ScheduledTask | Where-Object { $_.TaskPath -notlike '\\Microsoft\\Windows\\*' } | ForEach-Object {
  $info = $_ | Get-ScheduledTaskInfo -ErrorAction SilentlyContinue
  if ($info.LastTaskResult -ne 0 -and $info.LastRunTime -gt (Get-Date).AddDays(-7)) { $_ }
} | Measure-Object).Count`;

  const [tasksResult, failedResult] = await Promise.all([
    runPowerShell(command, { timeout: 30000 }),
    runPowerShell(failedCountCommand, { parseJson: false, timeout: 20000 }),
  ]);

  if (!tasksResult.success) {
    throw new Error(`Failed to get scheduled tasks: ${tasksResult.error}`);
  }

  const rawTasks = Array.isArray(tasksResult.data) ? tasksResult.data : tasksResult.data ? [tasksResult.data] : [];

  const tasks: ScheduledTask[] = rawTasks.map((t: Record<string, unknown>) => ({
    name: String(t.Name || ""),
    path: String(t.Path || ""),
    state: String(t.State || "Unknown"),
    lastRun: String(t.LastRun || "Never"),
    lastResult: String(t.LastResult || "Unknown"),
    nextRun: String(t.NextRun || "Not scheduled"),
    author: String(t.Author || ""),
  }));

  const failedCount = failedResult.success ? parseInt(String(failedResult.data).trim(), 10) || 0 : 0;

  // Build recommendations
  const recommendations: string[] = [];

  const failedTasks = tasks.filter((t) => t.lastResult !== "0x0" && t.lastRun !== "Never");

  if (failedTasks.length > 0) {
    recommendations.push(
      `⚠️ ${failedTasks.length} task(s) had non-zero exit codes recently:`
    );
    for (const t of failedTasks.slice(0, 5)) {
      recommendations.push(`  - ${t.name} (result: ${t.lastResult}, last run: ${t.lastRun})`);
    }
  }

  const disabledTasks = tasks.filter((t) => t.state === "Disabled");
  if (disabledTasks.length > 3) {
    recommendations.push(
      `${disabledTasks.length} tasks are disabled. Review if any should be re-enabled.`
    );
  }

  // Check for tasks that haven't run in a long time but are still enabled
  const stale = tasks.filter(
    (t) => t.state === "Ready" && t.lastRun === "Never" && t.nextRun === "Not scheduled"
  );
  if (stale.length > 0) {
    recommendations.push(
      `${stale.length} task(s) are enabled but have never run and have no next schedule. These may be orphaned.`
    );
  }

  if (recommendations.length === 0) {
    recommendations.push("All scheduled tasks are running normally. No failures detected.");
  }

  // Build summary
  const readyTasks = tasks.filter((t) => t.state === "Ready");
  const runningTasks = tasks.filter((t) => t.state === "Running");

  const summaryLines = [
    `Scheduled Tasks (non-Windows, ${filter} filter):`,
    `  Total shown: ${tasks.length} | Failed (7 days): ${failedCount}`,
    `  Ready: ${readyTasks.length} | Running: ${runningTasks.length} | Disabled: ${disabledTasks.length}`,
    "",
    ...tasks.slice(0, 15).map(
      (t) => `  - ${t.name} [${t.state}] — Last: ${t.lastRun} (${t.lastResult}) | Next: ${t.nextRun}`
    ),
  ];

  if (tasks.length > 15) {
    summaryLines.push(`  ... and ${tasks.length - 15} more`);
  }

  return {
    tasks,
    totalCount: tasks.length,
    failedCount,
    summary: summaryLines.join("\n"),
    recommendations,
  };
}
