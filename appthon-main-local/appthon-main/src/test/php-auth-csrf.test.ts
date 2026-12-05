import { beforeEach, describe, expect, it, vi } from "vitest";

const expiredMessage = "Your session token expired. Refresh and try again.";

describe("Appthon auth CSRF recovery", () => {
  beforeEach(() => {
    document.cookie = "APPTHONCSRF=; Max-Age=0; path=/";
    vi.resetModules();
    vi.restoreAllMocks();
  });

  it("refreshes a stale token and retries the rejected auth request once", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/v1/appthon/auth/csrf") {
        document.cookie = "APPTHONCSRF=fresh-token; path=/";
        return new Response(JSON.stringify({ csrfToken: "fresh-token" }), { status: 200 });
      }

      const token = new Headers(init?.headers).get("X-CSRF-Token");
      if (token !== "fresh-token") {
        return new Response(JSON.stringify({ error: expiredMessage }), { status: 403 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    document.cookie = "APPTHONCSRF=stale-token; path=/";

    const { phpAuthRequest } = await import("@/lib/php-auth");
    const result = await phpAuthRequest<{ ok: boolean }>("/login", { email: "person@example.test", password: "example" });

    expect(result).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe("/api/v1/appthon/auth/login");
    expect(String(fetchMock.mock.calls[1]?.[0])).toBe("/api/v1/appthon/auth/csrf");
    expect(new Headers(fetchMock.mock.calls[2]?.[1]?.headers).get("X-CSRF-Token")).toBe("fresh-token");
  });

  it("uses the configured production API base and resolves legacy media paths", async () => {
    vi.stubEnv("VITE_API_BASE_URL", "https://api.saccommunity.com/v1/");
    const { phpApiResourceUrl, phpApiUrl } = await import("@/lib/php-api-url");

    expect(phpApiUrl("/appthon/auth/me")).toBe("https://api.saccommunity.com/v1/appthon/auth/me");
    expect(phpApiResourceUrl("/api/v1/media/asset-id")).toBe("https://api.saccommunity.com/v1/media/asset-id");
    vi.unstubAllEnvs();
  });
});
