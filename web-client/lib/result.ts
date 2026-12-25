/** Outcome of something that can fail for reasons the user should see. */
export type Result<T = undefined> = { readonly ok: true; readonly value: T } | Failure;
interface Failure {
  readonly ok: false;
  readonly error: string;
}

export const success = <T>(value: T): Result<T> => ({ ok: true, value });
export const failure = (error: string): Failure => ({ ok: false, error });
