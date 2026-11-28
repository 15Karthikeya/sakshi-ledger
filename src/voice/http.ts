/** fetch with timeout, caller abort, and a bounded number of retries (network errors / 5xx only). */
export async function fetchBounded(url: string, init: RequestInit & { timeoutMs?: number; retries?: number; signal?: AbortSignal } = {}): Promise<Response> {
  const { timeoutMs = 15000, retries = 1, signal, ...rest } = init;
  let last: unknown;
  for (let i = 0; i <= retries; i++) {
    signal?.throwIfAborted();
    const ctl = new AbortController();
    const onAbort = () => ctl.abort();
    signal?.addEventListener("abort", onAbort);
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const r = await fetch(url, { ...rest, signal: ctl.signal });
      if (r.status < 500) return r;
      last = new Error(`HTTP ${r.status}`);
    } catch (e) {
      if (signal?.aborted) throw e;
      last = e;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    }
  }
  throw last;
}
