import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { csrf } from "hono/csrf";
import type { Door } from "./auth.ts";
import { FAULTS, type Fault, type Simulator } from "./simulator.ts";
import type { ContainerSwitch } from "./switch.ts";

export interface Parts {
  container: ContainerSwitch;
  door: Door;
  simulator: Simulator | null;
  secureCookie: boolean;
}

export function createApp({ container, door, simulator, secureCookie }: Parts): Hono {
  const app = new Hono();
  const status = () => ({
    ...container.status(),
    faults: simulator ? FAULTS : null,
    fault: simulator?.waiting() ?? null,
  });

  app.use(csrf());
  app.get("/healthz", (c) => c.text("ok"));

  app.post("/api/login", async (c) => {
    const { password } = await c.req.json<{ password?: unknown }>().catch(() => ({ password: "" }));
    const session = door.enter(String(password));
    if (session === "wait") return c.json({ error: "Too many attempts. Wait a minute." }, 429);
    if (!session) return c.json({ error: "Wrong password." }, 401);
    setCookie(c, "session", session, {
      httpOnly: true,
      sameSite: "Strict",
      secure: secureCookie,
      path: "/",
      maxAge: 86_400,
    });
    return c.json(status());
  });

  app.use("/api/*", async (c, next) => {
    if (!door.admits(getCookie(c, "session"))) return c.json({ error: "Please sign in." }, 401);
    await next();
  });

  app.get("/api/status", (c) => c.json(status()));
  for (const [path, wish] of [
    ["/api/start", "on"],
    ["/api/stop", "off"],
  ] as const)
    app.post(path, (c) => {
      const accepted = container.press(wish);
      if (accepted) void container.checkAgain();
      return c.json(status(), accepted ? 202 : 409);
    });

  if (simulator)
    app.post("/api/faults/:fault", (c) => {
      const fault = c.req.param("fault");
      if (!Object.hasOwn(FAULTS, fault)) return c.json({ error: "Unknown fault." }, 404);
      simulator.cause(fault as Fault);
      return c.json(status());
    });

  app.use("*", serveStatic({ root: "./dist" }));
  return app;
}
