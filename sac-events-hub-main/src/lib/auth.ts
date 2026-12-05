import { useEffect, useSyncExternalStore } from "react";
import { apiRequest, publishAuthChange } from "./api";

export type SacAccount = {
  id: string;
  name: string;
  email: string;
  roles: string[];
};

type AuthState = { account: SacAccount | null; ready: boolean };
const ACCOUNT_KEY = "sac-account";
export const AUTH_RETURN_KEY = "sac-auth-return-to";

let state: AuthState = { account: null, ready: false };
let loading = false;
const listeners = new Set<() => void>();
const EMPTY: AuthState = { account: null, ready: false };

function notify() {
  listeners.forEach((listener) => listener());
  publishAuthChange();
}

function subscribe(callback: () => void) {
  listeners.add(callback);
  window.addEventListener("storage", callback);
  return () => {
    listeners.delete(callback);
    window.removeEventListener("storage", callback);
  };
}

function setAccount(account: SacAccount | null, ready = true) {
  state = { account, ready };
  if (account) localStorage.setItem(ACCOUNT_KEY, JSON.stringify(account));
  else localStorage.removeItem(ACCOUNT_KEY);
  localStorage.removeItem("sac-session");
  notify();
}

export function updateSavedAccountName(name: string): void {
  if (!state.account) return;
  setAccount({ ...state.account, name });
}

async function refreshSession() {
  if (loading || state.ready || typeof window === "undefined") return;
  loading = true;
  try {
    const result = await apiRequest<{ user: SacAccount | null }>("/auth/me");
    setAccount(result.user);
  } catch (error) {
    console.error("Could not restore the SAC session.", error);
    setAccount(null);
  } finally {
    loading = false;
  }
}

export function useSacAuth(): AuthState {
  const auth = useSyncExternalStore(subscribe, () => state, () => EMPTY);
  useEffect(() => {
    void refreshSession();
  }, []);
  return auth;
}

export function useSacAccount(): SacAccount | null {
  return useSacAuth().account;
}

export function getSavedAccount(): SacAccount | null {
  return state.account;
}

export function isSignedIn(): boolean {
  return state.account !== null;
}

export async function registerAccount(account: { name: string; email: string; password: string }): Promise<void> {
  const result = await apiRequest<{ user: SacAccount }>("/auth/register", {
    method: "POST",
    body: { name: account.name, email: account.email, password: account.password },
  });
  setAccount(result.user);
}

export async function loginAccount(email: string, password: string): Promise<void> {
  const result = await apiRequest<{ user: SacAccount }>("/auth/login", {
    method: "POST",
    body: { email, password },
  });
  setAccount(result.user);
}

export async function loginWithGoogle(credential: string): Promise<void> {
  const result = await apiRequest<{ user: SacAccount }>("/auth/google", {
    method: "POST",
    body: { credential },
  });
  setAccount(result.user);
}

export async function changeAccountPassword(currentPassword: string, newPassword: string): Promise<void> {
  await apiRequest<{ ok: true }>("/auth/change-password", {
    method: "POST",
    body: { currentPassword, newPassword },
  });
}

export async function logoutAccount(): Promise<void> {
  await apiRequest<{ ok: true }>("/auth/logout", { method: "POST" });
  setAccount(null);
}
