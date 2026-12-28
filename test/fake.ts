import type { Saved } from "../src/decide.ts";
import { type Deployment, isAlive, type Provider, Refused } from "../src/provider.ts";
import type { Store } from "../src/switch.ts";

export type Fate = "ok" | "refused" | "never arrives" | "answer lost" | "arrives late";

/** A provider whose network does exactly what a test asks for. */
export class FakeProvider implements Provider {
  deployments: Deployment[] = [];
  late = 0;
  created = 0;
  reachable = true;
  fate: Fate = "ok";
  /** Runs while a request to deploy is on its way. */
  meanwhile: () => void = () => {};

  async list() {
    if (!this.reachable) throw new Error("offline");
    return structuredClone(this.deployments);
  }

  async deploy() {
    const { fate, meanwhile } = this;
    this.fate = "ok";
    this.meanwhile = () => {};
    meanwhile();
    if (fate === "refused") throw new Refused("limit reached");
    if (fate === "arrives late") this.late++;
    if (fate === "ok" || fate === "answer lost") this.create();
    if (fate !== "ok") throw new Error("timeout");
    return this.deployments[0]?.id ?? "";
  }

  async remove({ id }: Deployment) {
    if (!this.reachable) throw new Error("offline");
    for (const d of this.deployments) if (d.id === id) d.status = "REMOVED";
  }

  create() {
    this.deployments.unshift({ id: `d${++this.created}`, status: "BUILDING" });
  }

  deliverLate() {
    for (; this.late; this.late--) this.create();
  }

  set(status: string) {
    for (const d of this.deployments) if (isAlive(d)) d.status = status;
  }

  alive() {
    return this.deployments.filter(isAlive).length;
  }
}

export class MemoryStore implements Store {
  saved: string | null = null;
  load() {
    return this.saved ? (JSON.parse(this.saved) as Saved) : null;
  }
  save(saved: Saved) {
    this.saved = JSON.stringify(saved);
  }
}
