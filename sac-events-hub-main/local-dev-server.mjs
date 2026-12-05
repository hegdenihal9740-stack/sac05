import { existsSync } from "node:fs";
import { spawn } from "node:child_process";
import { createServer, request as createRequest } from "node:http";
import { networkInterfaces } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const sacRoot = fileURLToPath(new URL(".", import.meta.url));
const appthonRoot = resolve(sacRoot, "..", "appthon-main-local", "appthon-main");
const backendRoot = resolve(sacRoot, "..", "shared-php-backend");
const entryPort = 8080;
const phpPort = 8090;
const children = [];
let stopping = false;
let emailWorkerTimer;

function getPhpCaBundle() {
  const configured = process.env.PHP_CURL_CAINFO || process.env.CURL_CA_BUNDLE || process.env.SSL_CERT_FILE;
  if (configured) {
    if (!existsSync(configured)) {
      throw new Error("PHP_CURL_CAINFO must point to an existing trusted CA bundle.");
    }
    return configured;
  }
  if (process.platform !== "win32") return null;

  const candidates = [
    resolve(process.env.ProgramFiles || "C:\\Program Files", "Git", "usr", "ssl", "certs", "ca-bundle.crt"),
    resolve(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "Git", "usr", "ssl", "certs", "ca-bundle.crt"),
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

const phpCaBundle = getPhpCaBundle();

function isPrivateIPv4(address) {
  const octets = address.split(".").map(Number);
  if (octets.length !== 4 || octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) {
    return false;
  }
  return octets[0] === 10
    || (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31)
    || (octets[0] === 192 && octets[1] === 168);
}

const lanAddresses = [...new Set(
  Object.values(networkInterfaces())
    .flatMap((interfaces) => interfaces ?? [])
    .filter((network) => network.family === "IPv4" && !network.internal && isPrivateIPv4(network.address))
    .map((network) => network.address),
)];
const acceptedHosts = new Set(["localhost", "127.0.0.1", "sac.localhost", ...lanAddresses]);

function getDestination(incoming, websocket = false) {
  const hostHeader = incoming.headers.host;
  if (!hostHeader) return undefined;

  try {
    const requestUrl = new URL(incoming.url ?? "/", `http://${hostHeader}`);
    const hostname = requestUrl.hostname.toLowerCase();
    if (hostname === "appthon.sac.localhost") {
      const path = requestUrl.pathname === "/"
        ? "/appthon/"
        : requestUrl.pathname.startsWith("/appthon/")
          ? requestUrl.pathname
          : `/appthon${requestUrl.pathname}`;
      if (websocket) return { port: 8084, path: `${path}${requestUrl.search}` };
      return { redirect: `http://localhost:${entryPort}${path}${requestUrl.search}` };
    }

    if (!acceptedHosts.has(hostname)) return undefined;
    if (requestUrl.pathname === "/appthon") {
      return { redirect: `/appthon/${requestUrl.search}` };
    }

    if (requestUrl.pathname === "/api" || requestUrl.pathname.startsWith("/api/")) {
      return { port: phpPort, path: incoming.url ?? "/" };
    }

    return {
      port: requestUrl.pathname.startsWith("/appthon/") ? 8084 : 8083,
      path: incoming.url ?? "/",
    };
  } catch {
    return undefined;
  }
}

function reportProxyError(hostHeader, error) {
  console.error(`Proxy error for ${hostHeader ?? "unknown host"}: ${error.message}`);
}

function handleRequest(incoming, outgoing) {
  const destination = getDestination(incoming);
  if (!destination) {
    outgoing.writeHead(421, { "content-type": "text/plain; charset=utf-8" });
    outgoing.end("Use localhost for SAC and localhost/appthon/ for Appthon.");
    return;
  }
  if (destination.redirect) {
    outgoing.writeHead(308, { location: destination.redirect });
    outgoing.end();
    return;
  }

  const upstream = createRequest({
    hostname: "127.0.0.1",
    port: destination.port,
    method: incoming.method,
    path: destination.path,
    headers: incoming.headers,
  });
  upstream.on("error", (error) => {
    reportProxyError(incoming.headers.host, error);
    if (!outgoing.headersSent) {
      outgoing.writeHead(502, { "content-type": "text/plain; charset=utf-8" });
      outgoing.end("The local application server is unavailable.");
    } else {
      outgoing.destroy(error);
    }
  });
  upstream.on("response", (response) => {
    outgoing.writeHead(response.statusCode ?? 502, response.statusMessage ?? "Bad Gateway", response.headers);
    response.pipe(outgoing);
  });
  incoming.pipe(upstream);
}

function handleUpgrade(incoming, socket, head) {
  const destination = getDestination(incoming, true);
  if (!destination || destination.redirect) {
    socket.end("HTTP/1.1 421 Misdirected Request\r\nConnection: close\r\n\r\n");
    return;
  }

  const upstream = createRequest({
    hostname: "127.0.0.1",
    port: destination.port,
    method: incoming.method,
    path: destination.path,
    headers: incoming.headers,
  });
  upstream.on("upgrade", (response, upstreamSocket, upstreamHead) => {
    socket.write(`HTTP/${response.httpVersion} ${response.statusCode} ${response.statusMessage}\r\n`);
    for (const [name, value] of Object.entries(response.headers)) {
      if (value !== undefined) socket.write(`${name}: ${Array.isArray(value) ? value.join(", ") : value}\r\n`);
    }
    socket.write("\r\n");
    if (upstreamHead.length) socket.write(upstreamHead);
    upstreamSocket.on("error", () => socket.destroy());
    socket.on("error", () => upstreamSocket.destroy());
    upstreamSocket.pipe(socket);
    socket.pipe(upstreamSocket);
  });
  upstream.on("response", (response) => {
    socket.end(`HTTP/1.1 ${response.statusCode} ${response.statusMessage}\r\nConnection: close\r\n\r\n`);
  });
  upstream.on("error", (error) => {
    reportProxyError(incoming.headers.host, error);
    socket.destroy();
  });
  upstream.end(head);
}

const gatewayHosts = ["127.0.0.1", "::1", ...lanAddresses];
const gateways = gatewayHosts.map(() => createServer(handleRequest));
for (const gateway of gateways) {
  gateway.on("upgrade", handleUpgrade);
  gateway.on("error", (error) => {
    console.error(`Local gateway failed: ${error.message}`);
    stop(1);
  });
}

function stop(exitCode = 0) {
  if (stopping) return;
  stopping = true;
  if (emailWorkerTimer) clearInterval(emailWorkerTimer);
  process.exitCode = exitCode;
  for (const gateway of gateways) {
    if (gateway.listening) gateway.close();
  }
  for (const child of children) {
    if (child.exitCode === null && child.signalCode === null) child.kill();
  }
}

function startProject(name, cwd, port) {
  const viteBin = resolve(cwd, "node_modules", "vite", "bin", "vite.js");
  const child = spawn(
    process.execPath,
    [viteBin, "dev", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
    {
      cwd,
      stdio: "inherit",
      env: {
        ...process.env,
        PHP_API_ORIGIN: `http://127.0.0.1:${phpPort}`,
        VITE_HMR_CLIENT_PORT: String(entryPort),
        SAC_LAN_HOSTS: lanAddresses.join(","),
      },
    },
  );
  children.push(child);
  child.on("error", (error) => {
    console.error(`Could not start ${name}: ${error.message}`);
    stop(1);
  });
  child.on("exit", (code, signal) => {
    if (!stopping) {
      console.error(`${name} exited with ${signal ?? `code ${code}`}.`);
      stop(code ?? 1);
    }
  });
}

function startPhpApi() {
  const phpIniOptions = phpCaBundle
    ? ["-d", `curl.cainfo=${phpCaBundle}`, "-d", `openssl.cafile=${phpCaBundle}`]
    : [];
  const child = spawn(
    "php",
    [...phpIniOptions, "-S", `127.0.0.1:${phpPort}`, "-t", backendRoot, resolve(backendRoot, "router.php")],
    {
      cwd: backendRoot,
      stdio: "inherit",
      env: {
        ...process.env,
        SAC_LAN_HOSTS: lanAddresses.join(","),
      },
    },
  );
  children.push(child);
  child.on("error", (error) => {
    console.error(`Could not start the PHP API: ${error.message}`);
    stop(1);
  });
  child.on("exit", (code, signal) => {
    if (!stopping) {
      console.error(`PHP API exited with ${signal ?? `code ${code}`}.`);
      stop(code ?? 1);
    }
  });
}

function startEmailWorker() {
  emailWorkerTimer = setInterval(() => {
    if (stopping) return;
    const child = spawn(
      "php",
      [resolve(backendRoot, "deliver-emails.php"), "--limit=20"],
      {
        cwd: backendRoot,
        stdio: "inherit",
        env: process.env,
      },
    );
    child.on("error", (error) => {
      console.error(`Could not run the email worker: ${error.message}`);
    });
  }, 60_000);
  emailWorkerTimer.unref();
}

process.on("SIGINT", () => stop());
process.on("SIGTERM", () => stop());

startPhpApi();
startEmailWorker();
startProject("SAC", sacRoot, 8083);
startProject("Appthon", appthonRoot, 8084);
let readyGateways = 0;
for (const [index, gateway] of gateways.entries()) {
  const host = gatewayHosts[index];
  if (!host) continue;
  gateway.listen(entryPort, host, () => {
    readyGateways += 1;
    if (readyGateways === gateways.length) {
      console.log(`Local site: http://localhost:${entryPort}/ (SAC) and http://localhost:${entryPort}/appthon/ (Appthon)`);
      for (const address of lanAddresses) {
        console.log(`LAN site: http://${address}:${entryPort}/ (SAC) and http://${address}:${entryPort}/appthon/ (Appthon)`);
      }
    }
  });
}
