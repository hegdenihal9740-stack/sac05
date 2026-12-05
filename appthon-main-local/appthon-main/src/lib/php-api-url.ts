export const PHP_API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL ||
  (import.meta.env.DEV ? "/api/v1" : "https://api.saccommunity.com/v1")
).replace(/\/+$/, "");

export function phpApiUrl(path: string): string {
  return `${PHP_API_BASE_URL}${path.startsWith("/") ? path : `/${path}`}`;
}

export function phpApiResourceUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const suffix = path.replace(/^\/(?:api\/)?v1(?=\/|$)/, "");
  return phpApiUrl(suffix);
}
