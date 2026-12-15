import type { SyncTrigger } from "../../shared/types.js";

export interface SyncDispatchInput {
  runId: number;
  trigger: SyncTrigger;
}

/** Abstraction for triggering Circular synchronization outside the request lifecycle. */
export interface SyncDispatcher {
  dispatchSync(input: SyncDispatchInput): Promise<void>;
}

export interface GitHubActionsSyncDispatcherOptions {
  token: string;
  repository: string;
  workflowId?: string;
  ref?: string;
  fetchImpl?: typeof fetch;
}

/**
 * Dispatches the GitHub Actions sync workflow via `workflow_dispatch`.
 * Uses standard Fetch API only so it bundles cleanly for Cloudflare Workers.
 */
export function createGitHubActionsSyncDispatcher(
  options: GitHubActionsSyncDispatcherOptions,
): SyncDispatcher {
  const token = options.token.trim();
  const repository = options.repository.trim();
  const workflowId = (options.workflowId ?? "sync.yml").trim() || "sync.yml";
  const ref = (options.ref ?? "main").trim() || "main";
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;

  if (!token) {
    throw new Error("GITHUB_SYNC_TOKEN må ikke være tom.");
  }
  if (!/^[^/\s]+\/[^/\s]+$/.test(repository)) {
    throw new Error(
      `Ugyldigt GITHUB_REPOSITORY format ("${repository}"). Forventede "ejer/repo".`,
    );
  }

  const endpoint = `https://api.github.com/repos/${repository}/actions/workflows/${encodeURIComponent(workflowId)}/dispatches`;

  return {
    async dispatchSync(input: SyncDispatchInput): Promise<void> {
      const response = await fetchImpl(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/vnd.github+json",
          "Content-Type": "application/json",
          "User-Agent": "nemtilbud-worker",
          "X-GitHub-Api-Version": "2022-11-28",
        },
        body: JSON.stringify({
          ref,
          inputs: {
            sync_run_id: String(input.runId),
            trigger: input.trigger,
          },
        }),
      });

      if (!response.ok) {
        const bodyText = await response.text().catch(() => "");
        const detail = bodyText ? `: ${bodyText.slice(0, 300)}` : "";
        throw new Error(
          `GitHub workflow_dispatch fejlede (${response.status})${detail}`,
        );
      }
    },
  };
}
