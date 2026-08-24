import { runPowerShell } from "../powershell.js";

interface ToastNotifyResult {
  sent: boolean;
  title: string;
  message: string;
  summary: string;
  recommendations: string[];
}

export async function toastNotify(params: {
  title: string;
  message: string;
  icon?: "info" | "warning" | "error";
}): Promise<ToastNotifyResult> {
  const { title, message, icon = "info" } = params;

  if (!title || title.trim().length === 0) {
    throw new Error("Title is required for toast notifications.");
  }

  if (!message || message.trim().length === 0) {
    throw new Error("Message is required for toast notifications.");
  }

  // Escape special characters for PowerShell strings
  const safeTitle = title.replace(/'/g, "''").replace(/`/g, "``");
  const safeMessage = message.replace(/'/g, "''").replace(/`/g, "``");

  // Map icon to BalloonTipIcon enum
  const iconMap = {
    info: "Info",
    warning: "Warning",
    error: "Error",
  };
  const balloonIcon = iconMap[icon] || "Info";

  // Use Windows Forms NotifyIcon for toast notification
  // This works on all Windows versions without additional dependencies
  const command = `Add-Type -AssemblyName System.Windows.Forms
$notify = New-Object System.Windows.Forms.NotifyIcon
$notify.Icon = [System.Drawing.SystemIcons]::Information
$notify.BalloonTipIcon = [System.Windows.Forms.ToolTipIcon]::${balloonIcon}
$notify.BalloonTipTitle = '${safeTitle}'
$notify.BalloonTipText = '${safeMessage}'
$notify.Visible = $true
$notify.ShowBalloonTip(5000)

# Keep alive briefly so notification displays, then clean up
Start-Sleep -Milliseconds 500
$notify.Dispose()
Write-Output "sent"`;

  const result = await runPowerShell(command, { parseJson: false, timeout: 10000 });

  if (!result.success) {
    throw new Error(`Failed to send toast notification: ${result.error}`);
  }

  return {
    sent: true,
    title,
    message,
    summary: `✓ Toast notification sent: "${title}" — ${message}`,
    recommendations: [
      "Notification displayed in the Windows system tray area.",
      "Toast notifications are best for important alerts — avoid spamming them.",
    ],
  };
}
