import { isApiError } from "./api";

export function errorMessage(e: unknown): string {
  return isApiError(e) ? e.message : "Une erreur inattendue est survenue";
}

/** Milliseconds to wait before the next unlock attempt, if the error carries one. */
export function retryAfter(e: unknown): number | null {
  return isApiError(e) && typeof e.retryAfterMs === "number" ? e.retryAfterMs : null;
}
