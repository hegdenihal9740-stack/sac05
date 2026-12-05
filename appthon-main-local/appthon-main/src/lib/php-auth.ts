import { phpApiUrl } from "./php-api-url";

export type PhpUser = { id: string; name: string; email: string; roles: string[] };

const csrfExpiredMessage = "Your session token expired. Refresh and try again.";

function csrfCookie(): string | undefined {
  const value = document.cookie.match(/(?:^|;\s*)APPTHONCSRF=([^;]+)/)?.[1];
  return value ? decodeURIComponent(value) : undefined;
}

async function refreshCsrfToken(): Promise<string> {
  const response = await fetch(phpApiUrl("/appthon/auth/csrf"), { credentials: "include", cache: "no-store" });
  const result = await response.json().catch(() => null) as { csrfToken?: string; error?: string } | null;
  if (!response.ok || !result?.csrfToken) {
    throw new Error(result?.error || "Could not refresh the secure session.");
  }
  return result.csrfToken;
}

export async function phpAuthRequest<T>(path: string, body?: unknown): Promise<T> {
  const method = body === undefined ? "GET" : "POST";
  const headers = new Headers(body === undefined ? { Accept: "application/json" } : {
      Accept: "application/json",
      "Content-Type": "application/json",
    });
  const init: RequestInit = { method, credentials: "include", cache: "no-store", headers };
  if (body !== undefined) {
    headers.set("X-CSRF-Token", csrfCookie() || await refreshCsrfToken());
    init.body = JSON.stringify(body);
  }
  let response = await fetch(phpApiUrl(`/appthon/auth${path}`), init);
  let result = await response.json().catch(() => null) as (T & { error?: string }) | null;
  if (body !== undefined && response.status === 403 && result?.error === csrfExpiredMessage) {
    headers.set("X-CSRF-Token", await refreshCsrfToken());
    response = await fetch(phpApiUrl(`/appthon/auth${path}`), init);
    result = await response.json().catch(() => null) as (T & { error?: string }) | null;
  }
  if (!response.ok) throw new Error(result?.error || `Authentication failed (${response.status}).`);
  if (path === "/login" || path === "/logout") {
    window.dispatchEvent(new Event("php-auth-changed"));
  }
  return result as T;
}

export async function getPhpUser(): Promise<PhpUser | null> {
  const result = await phpAuthRequest<{ user: PhpUser | null }>("/me");
  return result.user;
}
