import { serve } from "@hono/node-server";
import { createApp } from "./app.ts";
import { Door } from "./auth.ts";
import { railway } from "./railway.ts";
import { Simulator } from "./simulator.ts";
import { fileStore } from "./store.ts";
import { ContainerSwitch } from "./switch.ts";

const env = process.env;
const simulated = env.MODE !== "railway";

function required(name: string): string {
  const value = env[name];
  if (!value) throw new Error(`Set ${name}.`);
  return value;
}

function realProvider() {
  const serviceId = required("TARGET_SERVICE_ID");
  // Stop would remove this app itself.
  if (serviceId === env.RAILWAY_SERVICE_ID)
    throw new Error("TARGET_SERVICE_ID is this app. Use another service.");
  return railway({
    token: required("RAILWAY_TOKEN"),
    tokenType: env.RAILWAY_TOKEN_TYPE === "account" ? "account" : "project",
    projectId: required("TARGET_PROJECT_ID"),
    environmentId: required("TARGET_ENVIRONMENT_ID"),
    serviceId,
  });
}

const simulator = simulated ? new Simulator() : null;
const container = new ContainerSwitch(simulator ?? realProvider(), fileStore(env.DATA_DIR ?? "data"));
const password = simulated ? (env.APP_PASSWORD ?? "demo") : required("APP_PASSWORD");
const app = createApp({
  container,
  door: new Door(password),
  simulator,
  secureCookie: env.NODE_ENV === "production",
});

// Often while something is changing, seldom otherwise: Railway limits requests per hour.
const SETTLED = ["off", "running", "refused", "failed", "crashed", "gone", "lost"];
async function keepChecking(): Promise<void> {
  await container.check();
  const calm = SETTLED.includes(container.status().phase) && !container.status().unreachable;
  setTimeout(keepChecking, simulated ? 1_000 : calm ? 30_000 : 5_000);
}
void keepChecking();

const port = Number(env.PORT ?? 3000);
serve({ fetch: app.fetch, port }, () =>
  console.log(`${simulated ? "Simulated" : "Railway"} mode on port ${port}`),
);
