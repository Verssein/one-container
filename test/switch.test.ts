import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { type Attempt, decide, GRACE_MS } from "../src/decide.ts";
import { ContainerSwitch } from "../src/switch.ts";
import { FakeProvider, MemoryStore } from "./fake.ts";

let provider: FakeProvider;
let store: MemoryStore;
let now: number;
let container: ContainerSwitch;

const restart = () => new ContainerSwitch(provider, store, () => now);
const phase = () => container.status().phase;

beforeEach(async () => {
  provider = new FakeProvider();
  store = new MemoryStore();
  now = 1_000_000;
  container = restart();
  await container.check();
});

async function start() {
  assert.equal(container.press("on"), true);
  await container.check();
}

test("starts, shows the real state and stops", async () => {
  await start();
  assert.equal(phase(), "creating");
  provider.set("SUCCESS");
  await container.check();
  assert.equal(phase(), "running");
  container.press("off");
  assert.equal(phase(), "stopping");
  for (let i = 0; i < 3; i++) await container.check(); // asks, sees REMOVING, sees REMOVED
  assert.equal(phase(), "off");
});

test("says Stopping until the container is really gone", async () => {
  await start();
  provider.slowRemoval = true;
  container.press("off");
  await container.check();
  await container.check();
  assert.equal(phase(), "stopping");
  provider.finishRemoval();
  await container.check();
  assert.equal(phase(), "off");
});

test("a new start waits until the old container is gone", async () => {
  await start();
  provider.slowRemoval = true;
  container.press("off");
  await container.check();
  await container.check();
  await start();
  assert.deepEqual([phase(), provider.created], ["creating", 1]);
  provider.finishRemoval();
  await container.check();
  assert.deepEqual([phase(), provider.created, provider.overlaps], ["creating", 2, 0]);
});

test("a rejected token is not called a lost connection", async () => {
  provider.rejects = true;
  await container.check();
  const { unreachable, rejected, canStart, log } = container.status();
  assert.deepEqual([unreachable, rejected, canStart], ["Not Authorized", true, false]);
  assert.equal(log[0]?.text, "Railway refused to say what is running: Not Authorized");
  provider.rejects = false;
  provider.reachable = false;
  await container.check();
  assert.equal(container.status().rejected, false);
});

test("a double click creates one container", async () => {
  container.press("on");
  assert.equal(container.press("on"), false);
  await Promise.all([container.check(), container.check()]);
  await container.check();
  assert.equal(provider.created, 1);
});

test("a lost answer is not an error once the container shows up", async () => {
  provider.fate = "answer lost";
  await start();
  assert.equal(phase(), "unsure");
  assert.equal(container.status().canStart, false);
  await container.check();
  assert.equal(phase(), "creating");
  assert.equal(provider.created, 1);
});

test("a start that never arrived may be tried again, but only after a while", async () => {
  provider.fate = "never arrives";
  await start();
  now += GRACE_MS;
  await container.check();
  assert.deepEqual([phase(), container.status().canStart], ["unsure", false]);
  now += 1;
  assert.deepEqual([phase(), container.status().canStart], ["lost", true]);
  await start();
  assert.equal(provider.created, 1);
});

test("a start that arrives after Stop is removed", async () => {
  provider.fate = "arrives late";
  await start();
  container.press("off");
  await container.check();
  assert.deepEqual([phase(), container.status().canStart], ["off", false]);
  provider.deliverLate();
  await container.check();
  assert.equal(provider.alive(), 0);
});

test("a start that arrives after a second one leaves one container", async () => {
  provider.fate = "arrives late";
  await start();
  now += GRACE_MS + 1;
  await start();
  provider.deliverLate();
  assert.equal(provider.alive(), 2);
  await container.check();
  assert.equal(provider.alive(), 1);
});

test("Stop wins when it is pressed while the start is on its way", async () => {
  provider.meanwhile = () => assert.equal(container.press("off"), true);
  await start();
  await container.check();
  assert.equal(provider.alive(), 0);
});

test("checkAgain sees a press made during a check", async () => {
  const running = container.check();
  container.press("on");
  await Promise.all([running, container.checkAgain()]);
  assert.equal(provider.created, 1);
});

test("a restart in the middle of a start does not start again", async () => {
  let saved: string | null = null;
  provider.meanwhile = () => {
    saved = store.saved;
  };
  await start();
  store.saved = saved; // the app died before it could write down the answer
  container = restart();
  await container.check();
  assert.equal(phase(), "creating");
  assert.equal(provider.created, 1);
});

test("a refusal says why and can be tried again at once", async () => {
  provider.fate = "refused";
  await start();
  const { reason, canStart, canStop } = container.status();
  assert.deepEqual([phase(), reason, canStart, canStop], ["refused", "limit reached", true, false]);
});

test("a failed build and a crash are told apart, and neither starts again by itself", async () => {
  for (const [status, expected] of [
    ["FAILED", "failed"],
    ["CRASHED", "crashed"],
    ["REMOVED", "gone"],
  ] as const) {
    await start();
    provider.set(status);
    const { created } = provider;
    await container.check();
    await container.check();
    assert.deepEqual([phase(), container.status().canStart, provider.created], [expected, true, created]);
  }
});

test("without a view of Railway, Start is locked and Stop is remembered", async () => {
  await start();
  provider.reachable = false;
  await container.check();
  assert.deepEqual([container.status().unreachable, container.status().canStart], ["offline", false]);
  assert.equal(container.press("off"), true);
  await container.check();
  assert.equal(container.status().canStart, false);
  provider.reachable = true;
  await container.check();
  assert.equal(provider.alive(), 0);
  assert.equal(container.status().unreachable, null);
});

test("Start is locked until Railway was read once", () => {
  assert.equal(restart().status().canStart, false);
});

test("a container that already runs is taken over, not doubled", async () => {
  provider.create();
  container = restart();
  store.save({ wish: "on", attempt: null });
  container = restart();
  await container.check();
  assert.equal(phase(), "creating");
  assert.equal(provider.created, 1);
});

test("a status that Railway adds later counts as a container", async () => {
  await start();
  provider.set("SOMETHING_NEW");
  await container.check();
  assert.deepEqual([phase(), container.status().canStart], ["creating", false]);
});

test("the decision itself never adds a container next to another", () => {
  const attempt: Attempt = { state: "wanted", sentAt: 0, before: [], id: null, reason: null };
  assert.deepEqual(decide({ wish: "on", attempt }, []), { do: "deploy" });
  assert.deepEqual(decide({ wish: "on", attempt }, [{ id: "d1", status: "SUCCESS" }]), { do: "nothing" });
});

test("only one check talks to Railway at a time", async (t) => {
  const list = t.mock.method(provider, "list");
  await Promise.all([container.check(), container.check(), container.check()]);
  assert.equal(list.mock.callCount(), 1);
});

test("the log says in words what Railway reports, and shows an unknown status as it is", async () => {
  await start();
  for (const status of ["SUCCESS", "SOMETHING_NEW"]) {
    provider.set(status);
    await container.check();
  }
  const [newest, before] = container.status().log.map((entry) => entry.text);
  assert.match(before ?? "", /^Container \S+ is running\.$/);
  assert.match(newest ?? "", /^Container \S+ is SOMETHING_NEW\.$/);
});
