import { type Attempt, decide, learn, type Saved, type View, view } from "./decide.ts";
import { type Deployment, isAlive, type Provider, Refused } from "./provider.ts";

export interface Store {
  load(): Saved | null;
  save(saved: Saved): void;
}

export interface Status extends View {
  /** Set while Railway cannot be read. The phase is then the last one known. */
  unreachable: string | null;
  /** True if Railway answered but said no, for example because of the token. */
  rejected: boolean;
  /** False until Railway was read once. */
  checked: boolean;
  log: { id: number; at: number; text: string }[];
}

/** Remembers what the user wants and keeps Railway in line with it. */
export class ContainerSwitch {
  private saved: Saved;
  private seen: Deployment[] | null = null;
  private unreachable: string | null = null;
  private rejected = false;
  private log: Status["log"] = [];
  private checking: Promise<void> | null = null;
  private readonly provider: Provider;
  private readonly store: Store;
  private readonly now: () => number;

  constructor(provider: Provider, store: Store, now: () => number = Date.now) {
    this.provider = provider;
    this.store = store;
    this.now = now;
    this.saved = store.load() ?? { wish: "off", attempt: null };
  }

  status(): Status {
    const current = view(this.saved, this.seen ?? [], this.now());
    const blind = !this.seen || this.unreachable !== null;
    return {
      ...current,
      canStart: current.canStart && !blind,
      checked: this.seen !== null,
      unreachable: this.unreachable,
      rejected: this.rejected,
      log: this.log,
    };
  }

  /** Writes down what the user wants. A second click changes nothing. Returns false if it is not safe now. */
  press(wish: "on" | "off"): boolean {
    const { canStart, canStop } = this.status();
    if (wish === "on" ? !canStart : !canStop) return false;
    const attempt: Attempt = { state: "wanted", sentAt: 0, before: [], id: null, reason: null };
    // A request that may still arrive is remembered when the user presses Stop.
    const old = this.saved.attempt?.state === "unknown" ? this.saved.attempt : null;
    this.save({ wish, attempt: wish === "on" ? attempt : old });
    this.note(wish === "on" ? "You pressed Start." : "You pressed Stop.");
    return true;
  }

  /** Looks at Railway and does what is missing. Only one check runs at a time. */
  check(): Promise<void> {
    this.checking ??= this.run().finally(() => {
      this.checking = null;
    });
    return this.checking;
  }

  /** A check that starts after now, so it is sure to see a press that was just made. */
  async checkAgain(): Promise<void> {
    await this.checking;
    await this.check();
  }

  private async run(): Promise<void> {
    let seen: Deployment[];
    try {
      seen = await this.provider.list();
    } catch (error) {
      const rejected = error instanceof Refused;
      if (!this.unreachable || rejected !== this.rejected)
        this.note(
          `${rejected ? "Railway refused to say what is running" : "Railway cannot be reached"}: ${text(error)}`,
        );
      this.unreachable = text(error);
      this.rejected = rejected;
      return;
    }
    if (this.unreachable) this.note("Railway answers again.");
    this.unreachable = null;
    this.rejected = false;
    this.compare(seen);
    this.seen = seen;
    const attempt = learn(this.saved.attempt, seen);
    if (attempt !== this.saved.attempt) this.save({ ...this.saved, attempt });

    const action = decide(this.saved, seen);
    if (action.do === "deploy") await this.deploy(seen);
    if (action.do === "remove") for (const deployment of action.deployments) await this.remove(deployment);
  }

  private async deploy(seen: Deployment[]): Promise<void> {
    const sent: Attempt = {
      state: "unknown",
      sentAt: this.now(),
      before: seen.map((d) => d.id),
      id: null,
      reason: null,
    };
    this.save({ ...this.saved, attempt: sent });
    let result: Attempt;
    try {
      result = { ...sent, state: "sent", id: await this.provider.deploy() };
      this.note("Railway accepted the start.");
    } catch (error) {
      result = { ...sent, state: error instanceof Refused ? "refused" : "unknown", reason: text(error) };
      this.note(
        `${error instanceof Refused ? "Railway refused the start" : "No answer to the start"}: ${text(error)}`,
      );
    }
    // The user may have pressed Stop in the meantime. The wish stays theirs.
    this.save({ ...this.saved, attempt: result });
  }

  private async remove(deployment: Deployment): Promise<void> {
    try {
      await this.provider.remove(deployment);
      this.note(`Asked Railway to remove ${name(deployment)}.`);
    } catch (error) {
      // Removing twice does no harm, so the next check simply tries again.
      this.note(`Could not remove ${name(deployment)}, will try again: ${text(error)}`);
    }
  }

  private compare(seen: Deployment[]): void {
    for (const deployment of seen) {
      const before = this.seen?.find((d) => d.id === deployment.id)?.status;
      if (before !== deployment.status && (this.seen || isAlive(deployment)))
        this.note(`${name(deployment)} ${IN_WORDS[deployment.status] ?? `is ${deployment.status}`}.`);
    }
  }

  private save(saved: Saved): void {
    this.store.save(saved);
    this.saved = saved;
  }

  private note(entry: string): void {
    const id = (this.log[0]?.id ?? 0) + 1;
    this.log = [
      { id, at: this.now(), text: entry.charAt(0).toUpperCase() + entry.slice(1) },
      ...this.log,
    ].slice(0, 30);
  }
}

/** Railway's own statuses, for the log. One that is not listed here is shown as it is. */
const IN_WORDS: Record<string, string> = {
  QUEUED: "is waiting for its turn",
  INITIALIZING: "is being prepared",
  BUILDING: "is being built",
  DEPLOYING: "is starting",
  SUCCESS: "is running",
  SLEEPING: "is asleep",
  REMOVING: "is being removed",
  REMOVED: "is gone",
  CRASHED: "crashed",
  FAILED: "could not be started",
};

// Railway's ids are long. The first part is enough to tell two containers apart.
const name = ({ id }: Deployment) => `container ${id.slice(0, 8)}`;
const text = (error: unknown) => (error instanceof Error ? error.message : String(error));
