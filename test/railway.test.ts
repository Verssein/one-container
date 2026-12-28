import assert from "node:assert/strict";
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { type TestContext, test } from "node:test";
import { Refused } from "../src/provider.ts";
import { type RailwayConfig, railway } from "../src/railway.ts";

type Request = { headers: IncomingHttpHeaders; body: { query: string; variables: unknown } };

/** A real HTTP server in place of Railway. An answer of null means that it never comes. */
async function client(
  t: TestContext,
  answer: { status?: number; body?: unknown } | null,
  config: Partial<RailwayConfig> = {},
) {
  const requests: Request[] = [];
  const server = createServer(async (request, response) => {
    let text = "";
    for await (const chunk of request) text += chunk;
    requests.push({ headers: request.headers, body: JSON.parse(text) });
    if (answer) response.writeHead(answer.status ?? 200).end(JSON.stringify(answer.body ?? {}));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const provider = railway({
    token: "secret",
    tokenType: "project",
    projectId: "p",
    environmentId: "e",
    serviceId: "s",
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    timeoutMs: 200,
    ...config,
  });
  return { provider, requests };
}

test("lists deployments newest first", async (t) => {
  const node = (id: string, createdAt: string) => ({ node: { id, status: "SUCCESS", createdAt } });
  const edges = [node("old", "2026-01-01T00:00:00Z"), node("new", "2026-01-02T00:00:00Z")];
  const { provider, requests } = await client(t, { body: { data: { deployments: { edges } } } });
  assert.deepEqual(await provider.list(), [
    { id: "new", status: "SUCCESS" },
    { id: "old", status: "SUCCESS" },
  ]);
  assert.deepEqual(requests[0]?.body.variables, {
    input: { projectId: "p", environmentId: "e", serviceId: "s" },
  });
  assert.equal(requests[0]?.headers["project-access-token"], "secret");
  assert.equal(requests[0]?.headers.authorization, undefined);
});

test("sends an account token as a bearer token", async (t) => {
  const { provider, requests } = await client(
    t,
    { body: { data: { serviceInstanceDeployV2: "d1" } } },
    { tokenType: "account" },
  );
  assert.equal(await provider.deploy(), "d1");
  assert.equal(requests[0]?.headers.authorization, "Bearer secret");
});

test("cancels what is still being built and removes what runs", async (t) => {
  const { provider, requests } = await client(t, { body: { data: { ok: true } } });
  await provider.remove({ id: "d1", status: "BUILDING" });
  await provider.remove({ id: "d1", status: "SUCCESS" });
  assert.match(requests[0]?.body.query ?? "", /deploymentCancel/);
  assert.match(requests[1]?.body.query ?? "", /deploymentRemove/);
});

test("only a clear no counts as a refusal", async (t) => {
  const errors = (message: string) => ({ body: { errors: [{ message }] } });
  for (const [answer, refused] of [
    [errors("Not Authorized"), true],
    [{ status: 429 }, true],
    [errors("Problem processing request"), false],
    [{ status: 502 }, false],
    [{ body: {} }, false],
    [null, false],
  ] as const) {
    const { provider } = await client(t, answer);
    await assert.rejects(provider.deploy(), (error: Error) => {
      assert.equal(error instanceof Refused, refused, `${JSON.stringify(answer)}: ${error.message}`);
      assert.doesNotMatch(error.message, /secret/);
      return true;
    });
  }
});
