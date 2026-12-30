import { type FormEvent, useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { FAULTS, Fault } from "../src/simulator.ts";
import type { Status } from "../src/switch.ts";
import { WORDS } from "./words.ts";

type Answer = Status & { faults: typeof FAULTS | null; fault: Fault | null };

async function api(path: string, body?: object): Promise<Response> {
  if (!body) return fetch(path);
  return fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function App() {
  const [status, setStatus] = useState<Answer | null>(null);
  const [signedOut, setSignedOut] = useState(false);
  const [offline, setOffline] = useState(false);

  const load = useCallback(async (path: string, body?: object) => {
    try {
      const response = await api(path, body);
      setOffline(false);
      setSignedOut(response.status === 401);
      // 409 means that the click was not safe any more. The answer still holds the current state.
      if (response.ok || response.status === 409) setStatus(await response.json());
    } catch {
      setOffline(true);
    }
  }, []);

  useEffect(() => {
    if (signedOut) return;
    void load("/api/status");
    const timer = setInterval(() => load("/api/status"), 1_000);
    return () => clearInterval(timer);
  }, [load, signedOut]);

  if (signedOut) return <SignIn onDone={() => setSignedOut(false)} />;
  if (!status) return <p>{offline ? "This page cannot reach its server." : "Loading…"}</p>;
  return <Panel status={status} offline={offline} send={(path) => load(path, {})} />;
}

function Panel(props: { status: Answer; offline: boolean; send: (path: string) => void }) {
  const { status, offline, send } = props;
  const words = WORDS[status.phase];
  const trouble = offline
    ? "This page cannot reach its server."
    : status.rejected
      ? `Railway refused to answer: ${status.unreachable}. Check the token and its permissions.`
      : status.unreachable && `Railway cannot be reached: ${status.unreachable}.`;
  return (
    <>
      {trouble && (
        <p className="notice" role="alert">
          <b>{trouble}</b> {status.checked && "Below is the last known state. "}Start is locked until this is
          solved.
        </p>
      )}
      <section className={`card ${status.checked ? words.tone : "busy"}`}>
        <p className="phase" role="status">
          <span className="dot" />
          {status.checked ? words.title : "Looking"}
        </p>
        <p>{status.checked ? words.text : "Asking Railway what is running."}</p>
        {status.reason && words.retry && <p className="soft">Reason: {status.reason}</p>}
        {words.retry && status.checked && <p className="safe">{words.retry}</p>}
        <div className="buttons">
          <button
            type="button"
            className="main"
            disabled={!status.canStart || offline}
            onClick={() => send("/api/start")}
          >
            Start
          </button>
          <button type="button" disabled={!status.canStop || offline} onClick={() => send("/api/stop")}>
            Stop
          </button>
        </div>
      </section>
      {status.faults && (
        <section>
          <h2>This is a simulation. Make something go wrong:</h2>
          <div className="faults">
            {Object.entries(status.faults).map(([fault, label]) => (
              <button
                type="button"
                key={fault}
                aria-pressed={fault === "crash" ? undefined : fault === status.fault}
                disabled={fault === "crash" && status.phase !== "running"}
                onClick={() => send(`/api/faults/${fault}`)}
              >
                {label}
              </button>
            ))}
          </div>
        </section>
      )}
      <section>
        <h2>What happened</h2>
        {!status.log.length && <p className="soft">Nothing yet.</p>}
        <ol className="log">
          {status.log.map(({ id, at, text }) => (
            <li key={id}>
              <time>{new Date(at).toLocaleTimeString()}</time>
              <span>{text}</span>
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}

function SignIn({ onDone }: { onDone: () => void }) {
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const password = new FormData(event.currentTarget).get("password");
    try {
      const response = await api("/api/login", { password });
      if (response.ok) onDone();
      else setError((await response.json()).error);
    } catch {
      setError("This page cannot reach its server.");
    }
  }
  return (
    <form onSubmit={submit}>
      <input
        id="password"
        name="password"
        type="password"
        aria-label="Password"
        placeholder="Password"
        autoComplete="current-password"
        required
      />
      <button type="submit" className="main">
        Sign in
      </button>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}

const root = document.getElementById("root");
if (root)
  createRoot(root).render(
    <main>
      <h1>One container</h1>
      <App />
    </main>,
  );
