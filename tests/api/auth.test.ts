import { describe, expect, it } from "vitest";
import { createApp } from "../../src/server/app.js";
import { createDatabase } from "../../src/server/db/client.js";
import type { CircularDataSource } from "../../src/server/ingestion/circular-data-source.js";

const emptyDataSource: CircularDataSource = {
  sourceName: "fake",
  async fetchCirculars() {
    return [];
  },
  async fetchOffers() {
    return [];
  },
};

function makeTestApp(options?: {
  appPassword?: string;
  sessionSecret?: string;
  now?: () => Date;
}) {
  const db = createDatabase(":memory:");
  const app = createApp({
    db,
    dataSource: emptyDataSource,
    clock: options?.now ?? (() => new Date("2026-12-01T10:00:00.000Z")),
    appPassword: options?.appPassword,
    sessionSecret: options?.sessionSecret,
  });
  return { db, app };
}

describe("NemTilbud Password Auth HTTP API seam (#47)", () => {
  it("bypasses auth when appPassword is unset or empty and reports authEnabled: false", async () => {
    for (const appPassword of [undefined, ""]) {
      const { db, app } = makeTestApp({ appPassword });
      try {
        const sessionRes = await app.request("/api/auth/session");
        expect(sessionRes.status).toBe(200);
        expect(await sessionRes.json()).toEqual({
          authenticated: true,
          authEnabled: false,
        });

        const settingsRes = await app.request("/api/settings");
        expect(settingsRes.status).toBe(200);

        const chainsRes = await app.request("/api/chains");
        expect(chainsRes.status).toBe(200);
      } finally {
        db.close();
      }
    }
  });

  it("returns 401 on protected /api/* routes except /api/health and /api/auth/* when appPassword is set", async () => {
    const { db, app } = makeTestApp({ appPassword: "secret-household-pw" });
    try {
      const healthRes = await app.request("/api/health");
      expect(healthRes.status).toBe(200);
      expect(await healthRes.json()).toEqual({ ok: true });

      const sessionRes = await app.request("/api/auth/session");
      expect(sessionRes.status).toBe(200);
      expect(await sessionRes.json()).toEqual({
        authenticated: false,
        authEnabled: true,
      });

      const protectedRequests = [
        app.request("/api/settings"),
        app.request("/api/chains"),
        app.request("/api/categories"),
        app.request("/api/offers"),
        app.request("/api/sync/status"),
        app.request("/api/sync", { method: "POST" }),
        app.request("/api/shopping-list"),
        app.request("/api/watches"),
        app.request("/api/watch-matches"),
        app.request("/api/alias-rules"),
        app.request("/api/trip-plan/optimize", { method: "POST" }),
      ];

      const responses = await Promise.all(protectedRequests);
      for (const res of responses) {
        expect(res.status).toBe(401);
        expect(await res.json()).toEqual({ error: "Ikke logget ind" });
      }
    } finally {
      db.close();
    }
  });

  it("sets a 90-day signed HttpOnly cookie on valid login, rejects invalid passwords, and enforces expiry/tampering", async () => {
    let nowMs = new Date("2026-12-01T10:00:00.000Z").getTime();
    const { db, app } = makeTestApp({
      appPassword: "rigtig-adgangskode-123",
      sessionSecret: "custom-hmac-secret",
      now: () => new Date(nowMs),
    });

    try {
      // Invalid password -> 401 and no cookie
      const badRes = await app.request("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password: "forkert-adgangskode" }),
      });
      expect(badRes.status).toBe(401);
      expect(badRes.headers.get("set-cookie")).toBeNull();
      expect(await badRes.json()).toEqual({ error: "Forkert adgangskode" });

      // Valid password over HTTP -> 200 and HttpOnly, SameSite=Lax, Max-Age=7776000, Path=/, without Secure
      const httpLoginRes = await app.request("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password: "rigtig-adgangskode-123" }),
      });
      expect(httpLoginRes.status).toBe(200);
      expect(await httpLoginRes.json()).toEqual({
        authenticated: true,
        authEnabled: true,
      });

      const httpCookieHeader = httpLoginRes.headers.get("set-cookie");
      expect(httpCookieHeader).toBeTruthy();
      expect(httpCookieHeader).toContain("HttpOnly");
      expect(httpCookieHeader).toContain("SameSite=Lax");
      expect(httpCookieHeader).toContain("Max-Age=7776000");
      expect(httpCookieHeader).toContain("Path=/");
      expect(httpCookieHeader).not.toContain("Secure");

      const cookiePair = httpCookieHeader!.split(";")[0]!;

      // Authenticated session & protected route access succeed
      const sessionRes = await app.request("/api/auth/session", {
        headers: { cookie: cookiePair },
      });
      expect(sessionRes.status).toBe(200);
      expect(await sessionRes.json()).toEqual({
        authenticated: true,
        authEnabled: true,
      });

      const chainsRes = await app.request("/api/chains", {
        headers: { cookie: cookiePair },
      });
      expect(chainsRes.status).toBe(200);

      // Tampered cookie is rejected with 401
      const tamperedRes = await app.request("/api/chains", {
        headers: { cookie: `${cookiePair}tampered` },
      });
      expect(tamperedRes.status).toBe(401);

      // HTTPS login sets Secure attribute (via x-forwarded-proto or https:// URL)
      const httpsProxyLoginRes = await app.request("/api/auth/login", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-proto": "https",
        },
        body: JSON.stringify({ password: "rigtig-adgangskode-123" }),
      });
      expect(httpsProxyLoginRes.status).toBe(200);
      expect(httpsProxyLoginRes.headers.get("set-cookie")).toContain("Secure");

      const httpsUrlLoginRes = await app.request(
        "https://nemtilbud.workers.dev/api/auth/login",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ password: "rigtig-adgangskode-123" }),
        },
      );
      expect(httpsUrlLoginRes.status).toBe(200);
      expect(httpsUrlLoginRes.headers.get("set-cookie")).toContain("Secure");

      // After 90 days + 1 second, cookie expires and is rejected
      nowMs += 7_776_001 * 1000;
      const expiredSessionRes = await app.request("/api/auth/session", {
        headers: { cookie: cookiePair },
      });
      expect(await expiredSessionRes.json()).toEqual({
        authenticated: false,
        authEnabled: true,
      });
      const expiredChainsRes = await app.request("/api/chains", {
        headers: { cookie: cookiePair },
      });
      expect(expiredChainsRes.status).toBe(401);
    } finally {
      db.close();
    }
  });

  it("invalidates existing session cookies if appPassword changes even when sessionSecret is unchanged", async () => {
    const db1 = createDatabase(":memory:");
    const db2 = createDatabase(":memory:");
    try {
      const app1 = createApp({
        db: db1,
        dataSource: emptyDataSource,
        clock: () => new Date("2026-12-01T10:00:00.000Z"),
        appPassword: "old-password",
        sessionSecret: "shared-secret",
      });
      const loginRes = await app1.request("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password: "old-password" }),
      });
      const cookiePair = loginRes.headers.get("set-cookie")!.split(";")[0]!;

      const app2 = createApp({
        db: db2,
        dataSource: emptyDataSource,
        clock: () => new Date("2026-12-01T10:00:00.000Z"),
        appPassword: "new-password",
        sessionSecret: "shared-secret",
      });
      const res = await app2.request("/api/chains", {
        headers: { cookie: cookiePair },
      });
      expect(res.status).toBe(401);
    } finally {
      db1.close();
      db2.close();
    }
  });

  it("clears the session cookie on POST /api/auth/logout", async () => {
    const { db, app } = makeTestApp({ appPassword: "my-secret-password" });
    try {
      const loginRes = await app.request("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password: "my-secret-password" }),
      });
      expect(loginRes.status).toBe(200);
      const cookiePair = loginRes.headers.get("set-cookie")!.split(";")[0]!;

      const logoutRes = await app.request("/api/auth/logout", {
        method: "POST",
        headers: {
          cookie: cookiePair,
          "x-forwarded-proto": "https",
        },
      });
      expect(logoutRes.status).toBe(200);
      expect(await logoutRes.json()).toEqual({
        authenticated: false,
        authEnabled: true,
      });

      const logoutCookieHeader = logoutRes.headers.get("set-cookie");
      expect(logoutCookieHeader).toBeTruthy();
      expect(logoutCookieHeader).toContain("Max-Age=0");
      expect(logoutCookieHeader).toContain("HttpOnly");
      expect(logoutCookieHeader).toContain("SameSite=Lax");
      expect(logoutCookieHeader).toContain("Path=/");
      expect(logoutCookieHeader).toContain("Secure");
    } finally {
      db.close();
    }
  });
});
