type ApiMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

let csrfToken: string | null = null;
const csrfExpiredMessage = "Your session token expired. Refresh and try again.";
const apiBaseUrl = (
  import.meta.env.VITE_API_BASE_URL ||
  (import.meta.env.DEV ? "/api/v1" : "https://api.saccommunity.com/v1")
).replace(/\/+$/, "");

function apiUrl(path: string): string {
  return `${apiBaseUrl}${path.startsWith("/") ? path : `/${path}`}`;
}

function csrfCookie(): string | null {
  const value = document.cookie.match(/(?:^|;\s*)SACCSRF=([^;]+)/)?.[1];
  return value ? decodeURIComponent(value) : null;
}

async function getCsrfToken(): Promise<string> {
  const fromCookie = csrfCookie();
  if (fromCookie) {
    csrfToken = fromCookie;
    return fromCookie;
  }
  if (csrfToken) return csrfToken;

  const response = await fetch(apiUrl("/auth/csrf"), { credentials: "include", cache: "no-store" });
  const payload = await response.json().catch(() => null) as { csrfToken?: string; error?: string } | null;
  if (!response.ok || !payload?.csrfToken) {
    throw new Error(payload?.error || "Could not start a secure session.");
  }
  csrfToken = payload.csrfToken;
  return csrfToken;
}

async function refreshCsrfToken(): Promise<string> {
  csrfToken = null;
  const response = await fetch(apiUrl("/auth/csrf"), { credentials: "include", cache: "no-store" });
  const payload = await response.json().catch(() => null) as { csrfToken?: string; error?: string } | null;
  if (!response.ok || !payload?.csrfToken) {
    throw new Error(payload?.error || "Could not refresh the secure session.");
  }
  csrfToken = payload.csrfToken;
  return csrfToken;
}

export async function apiRequest<T>(
  path: string,
  options: { method?: ApiMethod; body?: unknown } = {},
): Promise<T> {
  const method = options.method ?? "GET";
  const headers = new Headers({ Accept: "application/json" });
  if (options.body !== undefined) headers.set("Content-Type", "application/json");
  if (method !== "GET") headers.set("X-CSRF-Token", await getCsrfToken());

  const init: RequestInit = {
    method,
    credentials: "include",
    cache: "no-store",
    headers,
  };
  if (options.body !== undefined) init.body = JSON.stringify(options.body);
  let response = await fetch(apiUrl(path), init);
  let payload = await response.json().catch(() => null) as (T & { error?: string; csrfToken?: string }) | null;
  if (method !== "GET" && response.status === 403 && payload?.error === csrfExpiredMessage) {
    headers.set("X-CSRF-Token", await refreshCsrfToken());
    response = await fetch(apiUrl(path), init);
    payload = await response.json().catch(() => null) as (T & { error?: string; csrfToken?: string }) | null;
  }
  if (!response.ok) {
    throw new Error(payload?.error || `The request failed (${response.status}).`);
  }
  if (payload?.csrfToken) csrfToken = payload.csrfToken;
  return payload as T;
}

export function publishAuthChange(): void {
  window.dispatchEvent(new Event("sac-auth-change"));
}
