/** What this app needs from the place that runs the container. Railway and the simulator both provide it. */
export interface Provider {
  /** The deployments of the one service, newest first. */
  list(): Promise<Deployment[]>;
  /** Starts a new deployment and returns its id. */
  deploy(): Promise<string>;
  remove(deployment: Deployment): Promise<void>;
}

export interface Deployment {
  id: string;
  status: string;
}

/** The provider answered and said no, so nothing happened. Any other error leaves the outcome unknown. */
export class Refused extends Error {}

const OVER = ["FAILED", "CRASHED", "REMOVING", "REMOVED", "SKIPPED"];
const RUNNING = ["SUCCESS", "SLEEPING"];

/** A status we do not know counts as alive: better to refuse a start than to have two containers. */
export const isAlive = (d: Deployment) => !OVER.includes(d.status);
export const isLeaving = (d: Deployment) => d.status === "REMOVING";
export const isRunning = (d: Deployment) => RUNNING.includes(d.status);
