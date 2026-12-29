import { isRecord, isText } from "./values.ts";

export type Result<T = undefined> = { readonly ok: true; readonly value: T } | Failure;
interface Failure {
  readonly ok: false;
  readonly error: string;
  readonly status?: number;
}

export const success = <T>(value: T): Result<T> => ({ ok: true, value });
export const failure = (error: string, status?: number): Failure => ({ ok: false, error, status });

export function errorMessage(data: unknown): string | null {
  const detail = isRecord(data) ? data.detail : null;
  const message = Array.isArray(detail) && isRecord(detail[0]) ? detail[0].msg : detail;
  return isText(message) ? message : null;
}

export const CONNECTION_LOST = failure("Couldn’t reach the server.");
export const UNEXPECTED_RESPONSE = failure("Unexpected response from the Praxis API.");
