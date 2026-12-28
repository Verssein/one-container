import { type Deployment, type Provider, Refused } from "./provider.ts";

export interface RailwayConfig {
  token: string;
  /** A project token only reaches one environment. An account or workspace token reaches much more. */
  tokenType: "project" | "account";
  projectId: string;
  environmentId: string;
  serviceId: string;
  url?: string;
  timeoutMs?: number;
}

const LIST = `query ($input: DeploymentListInput!) {
  deployments(input: $input, first: 10) { edges { node { id status createdAt } } }
}`;
const DEPLOY = `mutation ($serviceId: String!, $environmentId: String!) {
  serviceInstanceDeployV2(serviceId: $serviceId, environmentId: $environmentId)
}`;
const REMOVE = "mutation ($id: String!) { deploymentRemove(id: $id) }";
const CANCEL = "mutation ($id: String!) { deploymentCancel(id: $id) }";

const NOT_BUILT_YET = ["INITIALIZING", "QUEUED", "WAITING", "BUILDING"];

export function railway(config: RailwayConfig): Provider {
  const { projectId, environmentId, serviceId } = config;
  const call = <T>(query: string, variables: object) => request<T>(config, query, variables);
  return {
    async list() {
      const data = await call<{ deployments: { edges: { node: Deployment & { createdAt: string } }[] } }>(
        LIST,
        {
          input: { projectId, environmentId, serviceId },
        },
      );
      return data.deployments.edges
        .map((edge) => edge.node)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map(({ id, status }) => ({ id, status }));
    },
    async deploy() {
      const data = await call<{ serviceInstanceDeployV2: string }>(DEPLOY, { serviceId, environmentId });
      return data.serviceInstanceDeployV2;
    },
    async remove({ id, status }) {
      // Not deploymentStop: it ends the process but is reported to leave the status at SUCCESS.
      await call(NOT_BUILT_YET.includes(status) ? CANCEL : REMOVE, { id });
    },
  };
}

async function request<T>(config: RailwayConfig, query: string, variables: object): Promise<T> {
  const auth: Record<string, string> =
    config.tokenType === "project"
      ? { "Project-Access-Token": config.token }
      : { Authorization: `Bearer ${config.token}` };
  const response = await fetch(config.url ?? "https://backboard.railway.com/graphql/v2", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...auth },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(config.timeoutMs ?? 15_000),
  });
  // A server error can happen after the work was done, so it does not count as a refusal.
  if (response.status >= 500) throw new Error(`HTTP ${response.status}`);
  if (!response.ok) throw new Refused(`HTTP ${response.status}`);
  const body = (await response.json()) as { data?: T | null; errors?: { message: string }[] };
  // GraphQL reports failures with status 200.
  const [error] = body.errors ?? [];
  if (error) throw meansNo(error.message) ? new Refused(error.message) : new Error(error.message);
  if (!body.data) throw new Error("An answer without data");
  return body.data;
}

/** Only messages that are sure to mean "nothing was done". Everything else stays unknown. */
const meansNo = (message: string) =>
  /not authorized|not found|invalid|limit|validation|cannot query/i.test(message);
