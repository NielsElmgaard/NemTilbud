import type { Context, Hono } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import type { Clock } from "../ingestion/circular-data-source.js";

export const SESSION_COOKIE_NAME = "nemtilbud_session";
export const SESSION_MAX_AGE_SECONDS = 90 * 24 * 60 * 60; // 7,776,000 seconds (90 days)

const encoder = new TextEncoder();

function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i]! ^ b[i]!;
  }
  return diff === 0;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function base64UrlToBytes(value: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) {
    return null;
  }
  const padded = value
    .replace(/-/g, "+")
    .replace(/_/g, "/")
    .padEnd(Math.ceil(value.length / 4) * 4, "=");
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

async function importHmacKey(secret: string) {
  return globalThis.crypto.subtle.importKey(
    "raw",
    toArrayBuffer(encoder.encode(secret)),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

/** Resolve the effective HMAC secret, deriving one from `appPassword` when `sessionSecret` is omitted. */
export function resolveSessionSecret(
  appPassword: string,
  sessionSecret?: string,
): string {
  return sessionSecret && sessionSecret.length > 0
    ? `${sessionSecret}:${appPassword}`
    : `nemtilbud-session:${appPassword}`;
}

/** Compare a submitted password against the expected password in constant time via SHA-256 digests. */
export async function verifyPasswordConstantTime(
  submitted: string,
  expected: string,
): Promise<boolean> {
  const [submittedDigest, expectedDigest] = await Promise.all([
    globalThis.crypto.subtle.digest(
      "SHA-256",
      toArrayBuffer(encoder.encode(submitted)),
    ),
    globalThis.crypto.subtle.digest(
      "SHA-256",
      toArrayBuffer(encoder.encode(expected)),
    ),
  ]);
  return timingSafeEqualBytes(
    new Uint8Array(submittedDigest),
    new Uint8Array(expectedDigest),
  );
}

/** Create an HMAC-SHA256 signed session token valid for 90 days from `nowMs`. */
export async function createSessionToken(
  secret: string,
  nowMs: number,
): Promise<string> {
  const exp = nowMs + SESSION_MAX_AGE_SECONDS * 1000;
  const nonce = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const payload = `v1.${exp}.${bytesToBase64Url(nonce)}`;
  const key = await importHmacKey(secret);
  const signature = await globalThis.crypto.subtle.sign(
    "HMAC",
    key,
    toArrayBuffer(encoder.encode(payload)),
  );
  return `${payload}.${bytesToBase64Url(new Uint8Array(signature))}`;
}

/** Verify a signed session token's HMAC-SHA256 signature and expiration against `nowMs`. */
export async function verifySessionToken(
  token: string | undefined,
  secret: string,
  nowMs: number,
): Promise<boolean> {
  if (!token) {
    return false;
  }
  const parts = token.split(".");
  if (parts.length !== 4) {
    return false;
  }
  const [version, expRaw, nonce, sigB64] = parts;
  if (
    version !== "v1" ||
    !expRaw ||
    !/^\d+$/.test(expRaw) ||
    !nonce ||
    !sigB64
  ) {
    return false;
  }
  const exp = Number(expRaw);
  if (!Number.isSafeInteger(exp) || exp <= nowMs) {
    return false;
  }
  const sigBytes = base64UrlToBytes(sigB64);
  if (!sigBytes) {
    return false;
  }
  const key = await importHmacKey(secret);
  const payload = `${version}.${expRaw}.${nonce}`;
  return globalThis.crypto.subtle.verify(
    "HMAC",
    key,
    toArrayBuffer(sigBytes),
    toArrayBuffer(encoder.encode(payload)),
  );
}

/** Determine whether the incoming request arrived over HTTPS. */
export function isHttpsRequest(c: Context): boolean {
  const forwardedProto = c.req
    .header("x-forwarded-proto")
    ?.split(",")[0]
    ?.trim()
    .toLowerCase();
  return (
    forwardedProto === "https" || c.req.url.toLowerCase().startsWith("https://")
  );
}

export interface RegisterAuthOptions {
  appPassword?: string;
  sessionSecret?: string;
  clock: Clock;
}

/** Register auth session/login/logout endpoints and `/api/*` protection middleware. */
export function registerPasswordAuth(
  app: Hono,
  options: RegisterAuthOptions,
): void {
  const configuredPassword =
    options.appPassword && options.appPassword.length > 0
      ? options.appPassword
      : undefined;
  const authEnabled = configuredPassword !== undefined;
  const effectiveSecret = configuredPassword
    ? resolveSessionSecret(configuredPassword, options.sessionSecret)
    : undefined;

  const isRequestAuthenticated = async (c: Context): Promise<boolean> => {
    if (!authEnabled || !effectiveSecret) {
      return true;
    }
    const token = getCookie(c, SESSION_COOKIE_NAME);
    return verifySessionToken(
      token,
      effectiveSecret,
      options.clock().getTime(),
    );
  };

  app.get("/api/auth/session", async (c) => {
    const authenticated = await isRequestAuthenticated(c);
    return c.json({
      authenticated,
      authEnabled,
    });
  });

  app.post("/api/auth/login", async (c) => {
    if (!authEnabled || !configuredPassword || !effectiveSecret) {
      return c.json({ authenticated: true, authEnabled: false });
    }

    let body: { password?: unknown };
    try {
      body = (await c.req.json()) as { password?: unknown };
    } catch {
      return c.json({ error: "Ugyldigt JSON-format" }, 400);
    }

    const submitted = typeof body?.password === "string" ? body.password : "";
    const valid = await verifyPasswordConstantTime(submitted, configuredPassword);
    if (!valid) {
      return c.json({ error: "Forkert adgangskode" }, 401);
    }

    const token = await createSessionToken(
      effectiveSecret,
      options.clock().getTime(),
    );
    setCookie(c, SESSION_COOKIE_NAME, token, {
      path: "/",
      httpOnly: true,
      sameSite: "Lax",
      maxAge: SESSION_MAX_AGE_SECONDS,
      secure: isHttpsRequest(c),
    });

    return c.json({
      authenticated: true,
      authEnabled: true,
    });
  });

  app.post("/api/auth/logout", (c) => {
    setCookie(c, SESSION_COOKIE_NAME, "", {
      path: "/",
      httpOnly: true,
      sameSite: "Lax",
      maxAge: 0,
      secure: isHttpsRequest(c),
    });

    return c.json({
      authenticated: !authEnabled,
      authEnabled,
    });
  });

  if (authEnabled) {
    app.use("/api/*", async (c, next) => {
      const reqPath = c.req.path;
      if (reqPath === "/api/health" || reqPath.startsWith("/api/auth/")) {
        await next();
        return;
      }
      const authenticated = await isRequestAuthenticated(c);
      if (!authenticated) {
        return c.json({ error: "Ikke logget ind" }, 401);
      }
      await next();
    });
  }
}
