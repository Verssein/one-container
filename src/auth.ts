import { createHash, createHmac, timingSafeEqual } from "node:crypto";

const DAY_MS = 86_400_000;
const MAX_FAILURES = 10;

/** One shared password. The cookie holds an end time and a signature, so nothing is stored on the server. */
export class Door {
  private failures: number[] = [];
  private readonly password: string;
  private readonly now: () => number;

  constructor(password: string, now: () => number = Date.now) {
    this.password = password;
    this.now = now;
  }

  /** Returns a session, null for a wrong password, or "wait" after too many wrong ones in a minute. */
  enter(attempt: string): string | null | "wait" {
    this.failures = this.failures.filter((at) => this.now() - at < 60_000);
    if (this.failures.length >= MAX_FAILURES) return "wait";
    if (!same(attempt, this.password)) {
      this.failures.push(this.now());
      return null;
    }
    const end = String(this.now() + DAY_MS);
    return `${end}.${this.sign(end)}`;
  }

  admits(session: string | undefined): boolean {
    const [end = "", signature = ""] = (session ?? "").split(".");
    return same(signature, this.sign(end)) && Number(end) > this.now();
  }

  private sign(end: string): string {
    return createHmac("sha256", this.password).update(end).digest("hex");
  }
}

/** Comparing hashes takes the same time wherever the two texts differ. */
function same(a: string, b: string): boolean {
  const hash = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(hash(a), hash(b));
}
