import { runPowerShell } from "../powershell.js";

interface UsbDevice {
  name: string;
  deviceId: string;
  status: string;
  class: string;
  manufacturer: string;
  isHub: boolean;
  ejectable: boolean;
}

interface UsbDevicesResult {
  devices: UsbDevice[];
  connectedCount: number;
  hubCount: number;
  ejectableCount: number;
  summary: string;
  recommendations: string[];
}

export async function usbDevices(): Promise<UsbDevicesResult> {
  const command = `Get-PnpDevice -Class USB, DiskDrive, HIDClass, Bluetooth -Status OK -ErrorAction SilentlyContinue |
  Where-Object { $_.InstanceId -like "USB*" -or $_.InstanceId -like "USBSTOR*" } |
  ForEach-Object {
    $isHub = $_.FriendlyName -match "Hub|Root"
    $ejectable = $_.Class -eq "DiskDrive" -or $_.InstanceId -like "USBSTOR*"
    [PSCustomObject]@{
      Name = $_.FriendlyName
      DeviceId = $_.InstanceId
      Status = $_.Status
      Class = $_.Class
      Manufacturer = if($_.Manufacturer) { $_.Manufacturer } else { "" }
      IsHub = $isHub
      Ejectable = $ejectable
    }
  } | Sort-Object @{Expression={$_.IsHub}; Descending=$false}, Name`;

  const result = await runPowerShell(command, { timeout: 10000 });
  if (!result.success) throw new Error(`Failed to list USB devices: ${result.error}`);

  const rawDevices = Array.isArray(result.data) ? result.data : result.data ? [result.data] : [];

  const devices: UsbDevice[] = rawDevices.map((d: Record<string, unknown>) => ({
    name: String(d.Name || "Unknown"),
    deviceId: String(d.DeviceId || ""),
    status: String(d.Status || ""),
    class: String(d.Class || ""),
    manufacturer: String(d.Manufacturer || ""),
    isHub: Boolean(d.IsHub),
    ejectable: Boolean(d.Ejectable),
  }));

  const connectedCount = devices.filter((d) => !d.isHub).length;
  const hubCount = devices.filter((d) => d.isHub).length;
  const ejectableCount = devices.filter((d) => d.ejectable).length;

  const recommendations: string[] = [];

  if (ejectableCount > 0) {
    recommendations.push(`${ejectableCount} ejectable USB storage device(s) connected. Safely eject before removing.`);
  }

  if (connectedCount === 0) {
    recommendations.push("No USB peripherals detected beyond hub controllers.");
  }

  if (recommendations.length === 0) {
    recommendations.push("USB devices look normal.");
  }

  return {
    devices,
    connectedCount,
    hubCount,
    ejectableCount,
    summary: [
      `USB Devices: ${connectedCount} peripheral(s) | ${hubCount} hub(s) | ${ejectableCount} ejectable`,
      "",
      ...devices.filter((d) => !d.isHub).slice(0, 15).map((d) => {
        const flags = d.ejectable ? " [ejectable]" : "";
        return `  - ${d.name}${flags}${d.manufacturer ? " (" + d.manufacturer + ")" : ""}`;
      }),
      hubCount > 0 ? `  + ${hubCount} USB hub/root hub controller(s)` : "",
    ].filter(Boolean).join("\n"),
    recommendations,
  };
}
