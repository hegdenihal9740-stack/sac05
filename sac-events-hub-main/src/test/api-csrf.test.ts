import { beforeEach, describe, expect, it, vi } from "vitest";

const expiredMessage = "Your session token expired. Refresh and try again.";

describe("API CSRF recovery", () => {
  beforeEach(() => {
    document.cookie = "SACCSRF=; Max-Age=0; path=/";
    vi.resetModules();
    vi.restoreAllMocks();
  });

  it("refreshes a stale token and retries the rejected request once", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/v1/auth/csrf") {
        document.cookie = "SACCSRF=fresh-token; path=/";
        return new Response(JSON.stringify({ csrfToken: "fresh-token" }), { status: 200 });
      }

      const token = new Headers(init?.headers).get("X-CSRF-Token");
      if (token !== "fresh-token") {
        return new Response(JSON.stringify({ error: expiredMessage }), { status: 403 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    document.cookie = "SACCSRF=stale-token; path=/";

    const { apiRequest } = await import("@/lib/api");
    const result = await apiRequest<{ ok: boolean }>("/auth/login", {
      method: "POST",
      body: { email: "person@example.test", password: "example" },
    });

    expect(result).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe("/api/v1/auth/login");
    expect(String(fetchMock.mock.calls[1]?.[0])).toBe("/api/v1/auth/csrf");
    expect(new Headers(fetchMock.mock.calls[2]?.[1]?.headers).get("X-CSRF-Token")).toBe("fresh-token");
  });

  it("uses the configured production API base URL", async () => {
    vi.stubEnv("VITE_API_BASE_URL", "https://api.saccommunity.com/v1/");
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ user: null }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const { apiRequest } = await import("@/lib/api");
    await apiRequest("/auth/me");

    expect(String(fetchMock.mock.calls[0]?.[0])).toBe("https://api.saccommunity.com/v1/auth/me");
    vi.unstubAllEnvs();
  });

  it("sends Google credentials to the PHP auth endpoint and stores the returned account", async () => {
    const account = {
      id: "google-user-id",
      name: "Google User",
      email: "person@example.test",
      roles: ["member"],
    };
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(JSON.stringify({ user: account, csrfToken: "rotated-token" }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const storedValues = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      setItem: (key: string, value: string) => storedValues.set(key, value),
      removeItem: (key: string) => storedValues.delete(key),
    });
    document.cookie = "SACCSRF=csrf-token; path=/";

    const { getSavedAccount, loginWithGoogle } = await import("@/lib/auth");
    await loginWithGoogle("signed-google-credential");

    expect(String(fetchMock.mock.calls[0]?.[0])).toBe("/api/v1/auth/google");
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
      credential: "signed-google-credential",
    });
    expect(new Headers(fetchMock.mock.calls[0]?.[1]?.headers).get("X-CSRF-Token")).toBe("csrf-token");
    expect(getSavedAccount()).toEqual(account);
  });
});
