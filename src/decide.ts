import { type Deployment, isAlive, isLeaving, isRunning } from "./provider.ts";

/** What has to survive a restart of the app. */
export interface Saved {
  wish: "on" | "off";
  attempt: Attempt | null;
}

/** One press of Start. It sends at most one request to Railway. */
export interface Attempt {
  /** unknown is written down before the request leaves, so a crash or a timeout cannot hide it. */
  state: "wanted" | "unknown" | "sent" | "refused";
  sentAt: number;
  /** The deployments that existed before. A new id in the list must be ours. */
  before: string[];
  id: string | null;
  reason: string | null;
}

export type Action = { do: "nothing" } | { do: "deploy" } | { do: "remove"; deployments: Deployment[] };

/** How long a request without an answer may still take effect. After that the user may try again. */
export const GRACE_MS = 60_000;

/** Compares the wish with what is really there. Presses never act on Railway, only this decision does. */
export function decide(saved: Saved, seen: Deployment[]): Action {
  const alive = seen.filter(isAlive);
  const extra = saved.wish === "off" ? alive : alive.slice(1);
  if (extra.length) return { do: "remove", deployments: extra };
  // A container that is being removed still runs for a moment, so a new one waits for it.
  const free = !alive.length && !seen.some(isLeaving);
  if (saved.wish === "on" && saved.attempt?.state === "wanted" && free) return { do: "deploy" };
  return { do: "nothing" };
}

/** Uses the list to settle what happened to the last press of Start. */
export function learn(attempt: Attempt | null, seen: Deployment[]): Attempt | null {
  if (attempt?.state === "wanted" && seen.some(isAlive)) return null; // it is already there
  if (attempt?.state !== "unknown") return attempt;
  const ours = seen.find((d) => !attempt.before.includes(d.id));
  return ours ? { ...attempt, state: "sent", id: ours.id } : attempt;
}

export type Phase =
  "off" | "creating" | "running" | "stopping" | "unsure" | "lost" | "refused" | "failed" | "crashed" | "gone";

export interface View {
  phase: Phase;
  canStart: boolean;
  canStop: boolean;
  reason: string | null;
}

/** What the screen may say, and which buttons are safe right now. */
export function view(saved: Saved, seen: Deployment[], now: number): View {
  const phase = phaseOf(saved, seen, now);
  const pending = saved.attempt?.state === "unknown" && !expired(saved.attempt, now);
  return {
    phase,
    canStart: !pending && !["creating", "running", "unsure"].includes(phase),
    canStop: ["creating", "running", "unsure", "lost"].includes(phase),
    reason: saved.attempt?.reason ?? null,
  };
}

function phaseOf({ wish, attempt }: Saved, seen: Deployment[], now: number): Phase {
  const alive = seen.filter(isAlive);
  if (wish === "off") return alive.length || seen.some(isLeaving) ? "stopping" : "off";
  if (alive.length) return alive.some(isRunning) ? "running" : "creating";
  if (!attempt) return seen[0]?.status === "CRASHED" ? "crashed" : "gone";
  if (attempt.state === "wanted") return "creating";
  if (attempt.state === "refused") return "refused";
  if (attempt.state === "unknown") return expired(attempt, now) ? "lost" : "unsure";
  const ours = seen.find((d) => d.id === attempt.id);
  if (!ours) return expired(attempt, now) ? "gone" : "creating"; // the list can lag behind
  if (ours.status === "FAILED") return "failed";
  return ours.status === "CRASHED" ? "crashed" : "gone";
}

const expired = (attempt: Attempt, now: number) => now - attempt.sentAt > GRACE_MS;
