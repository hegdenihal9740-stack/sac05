import { getRequest } from "@tanstack/react-start/server";

type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
const csrfExpiredMessage = "Your session token expired. Refresh and try again.";

function csrfFromCookie(cookie: string): string | undefined {
  const token = cookie.match(/(?:^|;\s*)APPTHONCSRF=([^;]+)/)?.[1];
  return token ? decodeURIComponent(token) : undefined;
}

export async function phpAppthonRequest<T>(
  path: string,
  method: HttpMethod = "GET",
  body?: unknown,
): Promise<T> {
  const request = getRequest();
  const cookie = request?.headers.get("cookie") ?? "";
  const configuredBase =
    process.env["PHP_API_BASE_URL"] ||
    process.env["VITE_API_BASE_URL"] ||
    import.meta.env.VITE_API_BASE_URL;
  const origin = process.env["PHP_API_ORIGIN"] || (request?.url ? new URL(request.url).origin : "");
  const apiBase = configuredBase
    ? configuredBase.replace(/\/+$/, "")
    : process.env["PHP_API_ORIGIN"] || import.meta.env.DEV
      ? `${origin}/api/v1`
      : "https://api.saccommunity.com/v1";
  if (!apiBase) throw new Error("The PHP API address is not configured.");
  const apiUrl = (apiPath: string) => `${apiBase}${apiPath}`;

  const send = (csrf?: string) => {
    const headers = new Headers({ Accept: "application/json" });
    if (cookie) headers.set("Cookie", cookie);
    if (body !== undefined) headers.set("Content-Type", "application/json");
    if (method !== "GET" && csrf) headers.set("X-CSRF-Token", csrf);
    const init: RequestInit = { method, headers, cache: "no-store" };
    if (body !== undefined) init.body = JSON.stringify(body);
    return fetch(apiUrl(`/appthon${path}`), init);
  };
  let response = await send(method === "GET" ? undefined : csrfFromCookie(cookie));
  let payload = await response.json().catch(() => null) as { error?: string } | null;
  if (method !== "GET" && response.status === 403 && payload?.error === csrfExpiredMessage) {
    const csrfHeaders = new Headers();
    if (cookie) csrfHeaders.set("Cookie", cookie);
    const csrfResponse = await fetch(apiUrl("/appthon/auth/csrf"), {
      headers: csrfHeaders,
      cache: "no-store",
    });
    const csrfPayload = await csrfResponse.json().catch(() => null) as { csrfToken?: string; error?: string } | null;
    if (!csrfResponse.ok || !csrfPayload?.csrfToken) {
      throw new Error(csrfPayload?.error || "Could not refresh the secure session.");
    }
    response = await send(csrfPayload.csrfToken);
    payload = await response.json().catch(() => null) as { error?: string } | null;
  }
  if (!response.ok) {
    throw new Error(payload?.error || `The PHP API returned ${response.status}.`);
  }
  return payload as T;
}
