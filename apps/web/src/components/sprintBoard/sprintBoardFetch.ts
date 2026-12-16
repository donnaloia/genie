import { readDesktopPrimaryBearerToken } from "~/environments/primary/desktopAuth";
import { resolvePrimaryEnvironmentHttpUrl } from "~/environments/primary/target";

/**
 * Calls the primary server's board API: bearer token in the desktop app, session cookie in a browser.
 * Query values go in `searchParams`: a `?` inside `path` would be escaped into the path and miss the route.
 */
export async function fetchSprintBoardApi(
  path: string,
  init: RequestInit = {},
  searchParams?: Record<string, string>,
): Promise<Response> {
  const bearerToken = await readDesktopPrimaryBearerToken();
  const headers = new Headers(init.headers);
  if (bearerToken) headers.set("authorization", `Bearer ${bearerToken}`);
  return fetch(resolvePrimaryEnvironmentHttpUrl(path, searchParams), {
    ...init,
    headers,
    credentials: bearerToken ? "omit" : "include",
  });
}
