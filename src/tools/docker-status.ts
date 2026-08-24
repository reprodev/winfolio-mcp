import { runPowerShell } from "../powershell.js";

interface ContainerInfo {
  id: string;
  name: string;
  image: string;
  status: string;
  ports: string;
  created: string;
}

interface DockerStatusResult {
  installed: boolean;
  running: boolean;
  containers: ContainerInfo[];
  containerCount: { total: number; running: number; stopped: number };
  images: number;
  summary: string;
  recommendations: string[];
}

export async function dockerStatus(): Promise<DockerStatusResult> {
  // First check if Docker is installed
  const checkCommand = `$dockerPath = Get-Command docker -ErrorAction SilentlyContinue; if ($dockerPath) { "installed" } else { "not-installed" }`;
  const checkResult = await runPowerShell(checkCommand, { parseJson: false });

  if (!checkResult.success || String(checkResult.data).trim() === "not-installed") {
    return {
      installed: false,
      running: false,
      containers: [],
      containerCount: { total: 0, running: 0, stopped: 0 },
      images: 0,
      summary: "Docker is not installed on this system.",
      recommendations: [
        "Docker Desktop is not installed. Install from https://www.docker.com/products/docker-desktop/ if needed.",
        "Alternatively, use WSL 2 with Docker Engine for a lighter-weight setup.",
      ],
    };
  }

  // Check if Docker daemon is running
  const daemonCommand = `docker info --format "{{.ServerVersion}}" 2>&1`;
  const daemonResult = await runPowerShell(daemonCommand, { parseJson: false, timeout: 10000 });

  if (!daemonResult.success || String(daemonResult.data).includes("error")) {
    return {
      installed: true,
      running: false,
      containers: [],
      containerCount: { total: 0, running: 0, stopped: 0 },
      images: 0,
      summary: "Docker is installed but the daemon is not running.",
      recommendations: [
        "Docker daemon is not running. Start Docker Desktop or run 'dockerd' to start the daemon.",
        "If Docker Desktop won't start, try restarting the Docker Desktop Service in services.msc.",
      ],
    };
  }

  // Get containers and images info
  const containersCommand = `docker ps -a --format "{{.ID}}|{{.Names}}|{{.Image}}|{{.Status}}|{{.Ports}}|{{.CreatedAt}}" 2>&1`;
  const imagesCommand = `(docker images --format "{{.ID}}" 2>&1 | Measure-Object).Count`;

  const [containersResult, imagesResult] = await Promise.all([
    runPowerShell(containersCommand, { parseJson: false, timeout: 10000 }),
    runPowerShell(imagesCommand, { parseJson: false, timeout: 10000 }),
  ]);

  // Parse containers
  const containers: ContainerInfo[] = [];
  if (containersResult.success && containersResult.data) {
    const lines = String(containersResult.data).trim().split("\n").filter(Boolean);
    for (const line of lines) {
      const parts = line.split("|");
      if (parts.length >= 4) {
        containers.push({
          id: parts[0]?.trim() || "",
          name: parts[1]?.trim() || "",
          image: parts[2]?.trim() || "",
          status: parts[3]?.trim() || "",
          ports: parts[4]?.trim() || "",
          created: parts[5]?.trim() || "",
        });
      }
    }
  }

  const runningContainers = containers.filter((c) => c.status.toLowerCase().startsWith("up"));
  const stoppedContainers = containers.filter((c) => !c.status.toLowerCase().startsWith("up"));
  const images = imagesResult.success ? parseInt(String(imagesResult.data).trim(), 10) || 0 : 0;

  // Build recommendations
  const recommendations: string[] = [];

  if (stoppedContainers.length > 5) {
    recommendations.push(
      `${stoppedContainers.length} stopped containers found. Run 'docker container prune' to clean up.`
    );
  }

  if (images > 20) {
    recommendations.push(
      `${images} Docker images stored locally. Run 'docker image prune' to remove unused images and free disk space.`
    );
  }

  if (runningContainers.length === 0 && containers.length > 0) {
    recommendations.push("No containers are currently running. All existing containers are stopped.");
  }

  // Check for containers using a lot of ports
  const portsInUse = runningContainers
    .filter((c) => c.ports)
    .map((c) => c.ports);
  if (portsInUse.length > 0) {
    recommendations.push(`Ports in use by Docker: ${portsInUse.join(", ")}`);
  }

  if (recommendations.length === 0) {
    recommendations.push("Docker is running and healthy. No issues detected.");
  }

  // Build summary
  const summaryLines = [
    `Docker: Running (daemon version ${String(daemonResult.data).trim()})`,
    `Containers: ${runningContainers.length} running, ${stoppedContainers.length} stopped (${containers.length} total)`,
    `Images: ${images}`,
  ];

  if (runningContainers.length > 0) {
    summaryLines.push("", "Running containers:");
    for (const c of runningContainers.slice(0, 10)) {
      summaryLines.push(`  - ${c.name} (${c.image}) — ${c.status}${c.ports ? ` [${c.ports}]` : ""}`);
    }
    if (runningContainers.length > 10) {
      summaryLines.push(`  ... and ${runningContainers.length - 10} more`);
    }
  }

  return {
    installed: true,
    running: true,
    containers,
    containerCount: { total: containers.length, running: runningContainers.length, stopped: stoppedContainers.length },
    images,
    summary: summaryLines.join("\n"),
    recommendations,
  };
}
