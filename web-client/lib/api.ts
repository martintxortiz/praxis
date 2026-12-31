import { CONNECTION_LOST, UNEXPECTED_RESPONSE, errorMessage, failure, success, type Result } from "./result";
import { LOGIN } from "./routes";

const TIMEOUT_MS = 10_000;

export async function request(path: string, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" = "GET", body?: unknown): Promise<Result<unknown>> {
  let response: Response;
  try {
    response = await fetch(`/api/v1${path}`, {
      method,
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    return CONNECTION_LOST;
  }
  if (response.status === 401) location.replace(LOGIN);
  if (response.status === 204) return success(null);
  const data: unknown = await response.json().catch(() => null);
  if (response.ok) return success(data);
  const text = response.status >= 500 ? "Couldn’t reach the Praxis API." : `Request failed (${response.status})`;
  return failure(errorMessage(data) ?? text, response.status);
}

// A 401 triggers a redirect to login. Holding the promise prevents error states from flashing before the page leaves.
export const unlessLoggedOut = <T>(result: Result<T>) => (!result.ok && result.status === 401 ? new Promise<never>(() => {}) : result);

export async function requestJson<T>(path: string, parse: (raw: unknown) => T | null): Promise<Result<T>> {
  const result = await request(path);
  if (!result.ok) return result;
  const parsed = parse(result.value);
  return parsed !== null ? success(parsed) : UNEXPECTED_RESPONSE;
}

export const loadJson = async <T>(path: string, parse: (raw: unknown) => T | null): Promise<Result<T>> =>
  unlessLoggedOut(await requestJson(path, parse));
