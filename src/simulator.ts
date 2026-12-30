import { type Deployment, isAlive, type Provider, Refused } from "./provider.ts";

export const FAULTS = {
  "lose-answer": "Lose the next answer",
  "arrive-late": "Deliver the next start 8 s late",
  "fail-build": "Fail the next build",
  refuse: "Refuse the next start",
  crash: "Crash the container",
  offline: "Go offline for 15 s",
} as const;
export type Fault = keyof typeof FAULTS;

/** Behaves like Railway as far as this app can see, and fails when told to. */
export class Simulator implements Provider {
  private deployments: (Deployment & { since: number; fails: boolean })[] = [];
  private count = 0;
  private next: Fault | null = null;
  private offlineUntil = 0;

  cause(fault: Fault): void {
    if (fault === "offline") this.offlineUntil = Date.now() + 15_000;
    else if (fault === "crash") {
      for (const d of this.deployments) if (d.status === "SUCCESS") d.status = "CRASHED";
    } else this.next = fault;
  }

  /** The fault that is still to come, or is happening now. */
  waiting(): Fault | null {
    return Date.now() < this.offlineUntil ? "offline" : this.next;
  }

  async list(): Promise<Deployment[]> {
    this.reachable();
    for (const d of this.deployments) this.age(d);
    return this.deployments.map(({ id, status }) => ({ id, status }));
  }

  async deploy(): Promise<string> {
    this.reachable();
    const fault = this.next;
    this.next = null;
    if (fault === "refuse") throw new Refused("Usage limit reached");
    if (fault === "arrive-late") {
      setTimeout(() => this.create(false), 8_000);
      throw new Error("Timed out");
    }
    const id = this.create(fault === "fail-build");
    if (fault === "lose-answer") throw new Error("Timed out");
    return id;
  }

  async remove({ id }: Deployment): Promise<void> {
    this.reachable();
    const found = this.deployments.find((d) => d.id === id);
    if (found && isAlive(found)) Object.assign(found, { status: "REMOVING", since: Date.now() });
  }

  private create(fails: boolean): string {
    const id = `demo-${++this.count}`;
    this.deployments = [{ id, status: "BUILDING", since: Date.now(), fails }, ...this.deployments].slice(
      0,
      10,
    );
    return id;
  }

  private age(d: { status: string; since: number; fails: boolean }): void {
    const seconds = (Date.now() - d.since) / 1000;
    if (d.status === "BUILDING" && seconds > 2) d.status = d.fails ? "FAILED" : "DEPLOYING";
    if (d.status === "DEPLOYING" && seconds > 4) d.status = "SUCCESS";
    if (d.status === "REMOVING" && seconds > 2) d.status = "REMOVED";
  }

  private reachable(): void {
    if (Date.now() < this.offlineUntil) throw new Error("Connection refused");
  }
}
