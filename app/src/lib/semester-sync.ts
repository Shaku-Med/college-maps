import { apiCall } from "@/lib/api";
import { setTerms } from "@/lib/semesters";

const FRESH_MS = 12 * 60 * 60_000;
const RETRY_MS = 60_000;

let nextAt = 0;

/** Brings the semester dates up to date, at most twice a day. Offline, the ones from last time stay. */
export async function refreshTerms() {
  if (Date.now() < nextAt) return;
  nextAt = Date.now() + RETRY_MS;
  const result = await apiCall<{ terms?: unknown } | null>("/v1/calendar", "GET");
  if (result.ok && setTerms(result.data?.terms)) nextAt = Date.now() + FRESH_MS;
}
