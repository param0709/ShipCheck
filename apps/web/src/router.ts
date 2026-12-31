export const ROUTES = ["/", "/demo", "/workspace", "/voltcart"] as const;
export type Route = (typeof ROUTES)[number];

export function routeFromPath(pathname: string): Route {
  const normalised = pathname.replace(/\/+$/, "") || "/";
  return (ROUTES as readonly string[]).includes(normalised) ? (normalised as Route) : "/";
}
