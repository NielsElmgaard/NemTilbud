import { useMutation, useQuery } from "@tanstack/react-query";
import type { AuthSessionResponse } from "../../shared/types.js";
import { authSessionQueryKey } from "../query-client.js";
import { fetchJson, fetchJsonOrNotFound } from "./api-client.js";

const AUTH_DISABLED_FALLBACK: AuthSessionResponse = {
  authenticated: true,
  authEnabled: false,
};

/** Query current authentication session status (falls back to open mode if 404). */
export function useAuthSessionQuery(fetcher: typeof fetch) {
  return useQuery({
    queryKey: authSessionQueryKey(),
    queryFn: ({ signal }) =>
      fetchJsonOrNotFound<AuthSessionResponse>(
        fetcher,
        "/api/auth/session",
        { signal },
        AUTH_DISABLED_FALLBACK,
        "Kunne ikke kontrollere login-status",
      ),
  });
}

/** Submit password to create a 90-day session cookie. */
export function useLoginMutation(fetcher: typeof fetch) {
  return useMutation({
    mutationFn: (password: string) =>
      fetchJson<AuthSessionResponse>(
        fetcher,
        "/api/auth/login",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ password }),
        },
        "Forkert adgangskode",
      ),
  });
}

/** Clear the active session cookie and return to the login screen. */
export function useLogoutMutation(fetcher: typeof fetch) {
  return useMutation({
    mutationFn: () =>
      fetchJson<AuthSessionResponse>(
        fetcher,
        "/api/auth/logout",
        { method: "POST" },
        "Kunne ikke logge ud",
      ),
  });
}
