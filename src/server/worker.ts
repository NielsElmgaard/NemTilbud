import { createApp } from "./app.js";
import { createD1Database, type D1DatabaseLike } from "./db/database.js";
import { createGitHubActionsSyncDispatcher } from "./ingestion/sync-dispatcher.js";
import { TjekDataSource } from "./ingestion/tjek-data-source.js";

export interface WorkerAssetsBinding {
  fetch(request: Request): Promise<Response>;
}

export interface WorkerExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

export interface Env {
  DB: D1DatabaseLike;
  ASSETS?: WorkerAssetsBinding;
  APP_PASSWORD?: string;
  SESSION_SECRET?: string;
  GITHUB_SYNC_TOKEN?: string;
  GITHUB_TOKEN?: string;
  GITHUB_REPOSITORY?: string;
  GITHUB_SYNC_WORKFLOW?: string;
  GITHUB_SYNC_REF?: string;
}

const worker = {
  async fetch(
    request: Request,
    env: Env,
    _ctx?: WorkerExecutionContext,
  ): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
      const githubToken = (env.GITHUB_SYNC_TOKEN ?? env.GITHUB_TOKEN)?.trim();
      const githubRepository = env.GITHUB_REPOSITORY?.trim();
      const syncDispatcher =
        githubToken && githubRepository
          ? createGitHubActionsSyncDispatcher({
              token: githubToken,
              repository: githubRepository,
              workflowId: env.GITHUB_SYNC_WORKFLOW,
              ref: env.GITHUB_SYNC_REF,
            })
          : undefined;

      const app = createApp({
        db: createD1Database(env.DB),
        dataSource: new TjekDataSource(),
        appPassword: env.APP_PASSWORD,
        sessionSecret: env.SESSION_SECRET,
        syncDispatcher,
      });
      return app.fetch(request);
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response("Not found", { status: 404 });
  },
};

export default worker;
