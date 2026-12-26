/** Outcome of something that can fail for reasons the user should see. */
export type Result<T = undefined> = { readonly ok: true; readonly value: T } | Failure;
interface Failure {
  readonly ok: false;
  readonly error: string;
  /** The HTTP status, when a server answered with an error. */
  readonly status?: number;
}

export const success = <T>(value: T): Result<T> => ({ ok: true, value });
export const failure = (error: string, status?: number): Failure => ({ ok: false, error, status });

/** For a request from the browser that got no usable answer. */
export const CONNECTION_LOST = failure("Couldn’t reach the server.");
