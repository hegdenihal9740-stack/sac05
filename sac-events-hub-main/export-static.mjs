import { cp, mkdir, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const sacRoot = fileURLToPath(new URL(".", import.meta.url));
const workspaceRoot = resolve(sacRoot, "..");
const appthonRoot = resolve(workspaceRoot, "appthon-main-local", "appthon-main");
const distRoot = resolve(workspaceRoot, "dist");
const apiOrigin = process.env.PHP_API_ORIGIN || "http://127.0.0.1:8090";

const projects = [
  {
    name: "SAC",
    root: sacRoot,
    publicRoot: resolve(sacRoot, ".output", "public"),
    outputRoot: distRoot,
    routePrefix: "",
    routes: [
      "/",
      "/account/tickets",
      "/arts",
      "/athletes",
      "/community-profile",
      "/culture",
      "/events",
      "/festivals",
      "/gaming",
      "/list-event",
      "/login",
      "/my-sac",
      "/organizer-dashboard",
      "/organizers",
      "/sports",
    ],
  },
  {
    name: "Appthon",
    root: appthonRoot,
    publicRoot: resolve(appthonRoot, ".output", "public"),
    outputRoot: resolve(distRoot, "appthon"),
    routePrefix: "/appthon",
    routes: [
      "/appthon/",
      "/appthon/about",
      "/appthon/admin",
      "/appthon/admin/audit",
      "/appthon/admin/content",
      "/appthon/admin/emails",
      "/appthon/admin/projects",
      "/appthon/admin/registrations",
      "/appthon/contact",
      "/appthon/faq",
      "/appthon/privacy",
      "/appthon/prizes",
      "/appthon/register",
      "/appthon/rules",
      "/appthon/schedule",
      "/appthon/submit",
    ],
  },
];

function htmlFilePath(project, route) {
  const relativeRoute = route.slice(project.routePrefix.length) || "/";
  if (relativeRoute === "/") return resolve(project.outputRoot, "index.html");
  return resolve(project.outputRoot, `.${relativeRoute}`, "index.html");
}

function createRequest(path) {
  return new Request(new URL(path, apiOrigin));
}

async function loadWorker(project) {
  const entry = resolve(project.root, ".output", "server", "index.mjs");
  const module = await import(pathToFileURL(entry).href);
  if (typeof module.default?.fetch !== "function") {
    throw new Error(`${project.name} build does not provide a server renderer.`);
  }
  return module.default;
}

async function renderRoute(project, worker, route) {
  const response = await worker.fetch(createRequest(route), {
    ASSETS: {
      fetch: async () => new Response("Not found", { status: 404 }),
    },
  });
  if (!response.ok) {
    throw new Error(`${project.name} failed to prerender ${route}: HTTP ${response.status}`);
  }
  const html = await response.text();
  if (!html.includes("<html") || !html.includes("</html>")) {
    throw new Error(`${project.name} did not return a complete HTML document for ${route}.`);
  }

  const destination = htmlFilePath(project, route);
  await mkdir(resolve(destination, ".."), { recursive: true });
  await writeFile(destination, html);
  console.log(`${project.name}: ${route} -> ${destination}`);
}

async function main() {
  process.env.PHP_API_ORIGIN = apiOrigin;
  await rm(distRoot, { recursive: true, force: true });
  await mkdir(distRoot, { recursive: true });

  for (const project of projects) {
    const worker = await loadWorker(project);
    await cp(project.publicRoot, project.outputRoot, { recursive: true });
    for (const route of project.routes) {
      await renderRoute(project, worker, route);
    }
  }

  const redirects = [
    "/appthon/* /appthon/index.html 200",
    "/* /index.html 200",
    "",
  ].join("\n");
  await writeFile(resolve(distRoot, "_redirects"), redirects);
  await writeFile(
    resolve(distRoot, "STATIC-DEPLOYMENT.txt"),
    [
      "Static SAC + Appthon build.",
      "SAC starts at / and Appthon starts at /appthon/.",
      "The PHP/MySQL API is not included in this folder.",
      "Client API calls default to https://api.saccommunity.com/v1.",
      "Set VITE_API_BASE_URL at build time to override the API base.",
      "Set VITE_GOOGLE_CLIENT_ID at build time to enable Continue with Google.",
      "The PHP API must use the same GOOGLE_CLIENT_ID; authorize each site origin in Google Cloud Console.",
      "The API must allow the exact frontend origin with credentialed CORS.",
      "Configure history fallbacks to /index.html and /appthon/index.html.",
      "Login, registration, submissions, admin actions, and live data need the API.",
      "The Appthon server functions are not available in a static-only deployment.",
      "",
    ].join("\n"),
  );
  console.log(`Static build ready at ${distRoot}`);
}

main().catch((error) => {
  console.error(`Static export failed: ${error.message}`);
  process.exitCode = 1;
});
