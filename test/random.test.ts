import assert from "node:assert/strict";
import { test } from "node:test";
import { GRACE_MS } from "../src/decide.ts";
import { ContainerSwitch } from "../src/switch.ts";
import { FakeProvider, type Fate, MemoryStore } from "./fake.ts";

// Clicks, lost answers, late requests, outages and restarts, in thousands of random orders.
const RUNS = Number(process.env.RUNS ?? 5_000);
const STEPS = 20;

test(`${RUNS} random histories keep the promises`, async () => {
  const seen = { late: 0, two: 0, crash: 0, refusedPress: 0 };
  for (let seed = 1; seed <= RUNS; seed++) await play(seed, seen);
  // The histories must contain what they are meant to test.
  for (const [what, times] of Object.entries(seen)) assert.ok(times > RUNS / 500, `${what}: only ${times}`);
});

async function play(seed: number, seen: Record<"late" | "two" | "crash" | "refusedPress", number>) {
  const random = generator(seed);
  const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)] as T;
  const provider = new FakeProvider();
  const store = new MemoryStore();
  let now = 0;
  let starts = 0;
  let last: "on" | "off" = "off";
  let container = new ContainerSwitch(provider, store, () => now);
  const history: string[] = [];
  const press = (wish: "on" | "off") => {
    const accepted = container.press(wish);
    if (accepted) last = wish;
    if (accepted && wish === "on") starts++;
    if (!accepted) seen.refusedPress++;
  };
  const say = () => `seed ${seed}: ${history.join(", ")}`;

  const events: Record<string, () => void | Promise<void>> = {
    start: () => press("on"),
    stop: () => press("off"),
    check: () => container.check(),
    time: () => {
      now += pick([1_000, GRACE_MS + 1, GRACE_MS + 1]);
    },
    "start that arrives late": async () => {
      provider.fate = "arrives late";
      press("on");
      await container.check();
      provider.fate = "ok";
    },
    late: () => {
      if (provider.late) seen.late++;
      provider.deliverLate();
    },
    fate: () => {
      provider.fate = pick<Fate>(["refused", "never arrives", "answer lost", "arrives late", "arrives late"]);
    },
    status: () => provider.set(pick(["DEPLOYING", "SUCCESS", "FAILED", "CRASHED"])),
    outage: () => {
      provider.reachable = !provider.reachable;
    },
    interrupt: () => {
      const wish = pick(["on", "off"] as const);
      provider.meanwhile = () => press(wish);
    },
    restart: () => {
      container = new ContainerSwitch(provider, store, () => now);
    },
    "crash while sending": async () => {
      let saved: string | null = null;
      provider.meanwhile = () => {
        saved = store.saved;
      };
      await container.check();
      provider.meanwhile = () => {};
      if (saved === null) return;
      seen.crash++;
      store.saved = saved;
      container = new ContainerSwitch(provider, store, () => now);
    },
  };
  const names = [
    ...Object.keys(events),
    "start",
    "start",
    "fate",
    "late",
    "time",
    "check",
    "check",
    "check",
    "check",
  ];

  for (let i = 0; i < STEPS; i++) {
    const name = pick(names);
    history.push(name);
    await events[name]?.();
    assert.ok(provider.created + provider.late <= starts, `more containers than presses of Start. ${say()}`);
    if (provider.alive() > 1) {
      seen.two++;
      provider.reachable = true;
      provider.meanwhile = () => {};
      await container.check();
      assert.ok(provider.alive() <= 1, `a second container survives a check. ${say()}`);
    }
  }

  // Now everything arrives and nothing fails any more.
  provider.reachable = true;
  provider.fate = "ok";
  provider.meanwhile = () => {};
  provider.deliverLate();
  for (let i = 0; i < 5; i++) await container.check();
  provider.set("SUCCESS");
  await container.check();
  const { phase } = container.status();
  assert.ok(provider.alive() <= 1, `two containers at the end. ${say()}`);
  if (last === "off") assert.equal(provider.alive(), 0, `runs although Stop was last. ${say()}`);
  assert.equal(phase === "running", provider.alive() === 1, `the screen says ${phase}. ${say()}`);
}

/** Mulberry32: the same seed always gives the same history. */
function generator(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}
