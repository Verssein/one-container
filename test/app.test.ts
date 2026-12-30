import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../src/app.ts";
import { Door } from "../src/auth.ts";
import { Simulator } from "../src/simulator.ts";
import { fileStore } from "../src/store.ts";
import { ContainerSwitch } from "../src/switch.ts";
import { FakeProvider, MemoryStore } from "./fake.ts";

async function setup() {
  let now = Date.now();
  const provider = new FakeProvider();
  const container = new ContainerSwitch(provider, new MemoryStore());
  await container.check();
  const app = createApp({
    container,
    door: new Door("open", () => now),
    simulator: null,
    secureCookie: true,
  });
  const post = (path: string, headers: Record<string, string> = {}, body = {}) =>
    app.request(path, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
  const login = async (password: string) => post("/api/login", {}, { password });
  const cookie = async () => (await login("open")).headers.get("set-cookie") ?? "";
  return { app, provider, post, login, cookie, wait: (ms: number) => (now += ms) };
}

test("nothing works without the password", async () => {
  const { app, post, login, provider } = await setup();
  assert.equal((await login("wrong")).status, 401);
  assert.equal((await app.request("/api/status")).status, 401);
  for (const headers of [{ cookie: "" }, { cookie: `session=${Date.now() + 1e9}.abc` }])
    assert.equal((await post("/api/start", headers)).status, 401);
  assert.equal(provider.created, 0);
});

test("a session starts and stops, and ends after a day", async () => {
  const { app, post, cookie, wait, provider } = await setup();
  const session = await cookie();
  assert.match(session, /HttpOnly/);
  assert.match(session, /Secure/);
  assert.match(session, /SameSite=Strict/);
  const headers = { cookie: session.split(";")[0] ?? "" };
  const answers = await Promise.all([post("/api/start", headers), post("/api/start", headers)]);
  assert.deepEqual(
    answers.map((a) => a.status),
    [202, 409],
  );
  await new Promise((done) => setTimeout(done, 20));
  assert.equal(provider.created, 1);
  assert.equal((await post("/api/stop", headers)).status, 202);
  wait(86_400_001);
  assert.equal((await app.request("/api/status", { headers })).status, 401);
});

test("guessing the password is slowed down", async () => {
  const { login, wait } = await setup();
  for (let i = 0; i < 10; i++) await login("wrong");
  assert.equal((await login("open")).status, 429);
  wait(60_001);
  assert.equal((await login("open")).status, 200);
});

test("faults can only be caused in the simulation", async () => {
  const { post, cookie } = await setup();
  assert.equal((await post("/api/faults/crash", { cookie: await cookie() })).status, 404);
});

test("the file store survives a restart", (t) => {
  const folder = mkdtempSync(join(tmpdir(), "switch-"));
  t.after(() => rmSync(folder, { recursive: true }));
  assert.equal(fileStore(folder).load(), null);
  fileStore(folder).save({ wish: "on", attempt: null });
  assert.deepEqual(fileStore(folder).load(), { wish: "on", attempt: null });
});

test("the simulation shows which fault is waiting, until it has happened", async () => {
  const simulator = new Simulator();
  assert.equal(simulator.waiting(), null);
  simulator.cause("refuse");
  assert.equal(simulator.waiting(), "refuse");
  await assert.rejects(simulator.deploy(), /limit/);
  assert.equal(simulator.waiting(), null);
  simulator.cause("offline");
  assert.equal(simulator.waiting(), "offline");
});
