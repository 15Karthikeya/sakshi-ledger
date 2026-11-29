/** One deadline covers connection, response body, and all retries. */
export async function fetchBounded(
  url: string,
  init: RequestInit & {
    timeoutMs?: number;
    retries?: number;
    signal?: AbortSignal;
  } = {},
): Promise<Response> {
  const { timeoutMs = 12000, retries = 0, signal, ...rest } = init;
  signal?.throwIfAborted();
  const ctl = new AbortController();
  const onAbort = () => ctl.abort(signal?.reason);
  signal?.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(
    () =>
      ctl.abort(new DOMException("Voice request timed out", "TimeoutError")),
    timeoutMs,
  );
  let last: unknown;
  try {
    for (let i = 0; i <= retries; i++) {
      ctl.signal.throwIfAborted();
      let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
      try {
        const r = await abortable(
          fetch(url, { ...rest, signal: ctl.signal }),
          ctl.signal,
        );
        if (r.status >= 500 && i < retries) {
          void r.body?.cancel();
          last = new Error(`HTTP ${r.status}`);
          continue;
        }
        reader = r.body?.getReader();
        const chunks: Uint8Array[] = [];
        let size = 0;
        if (reader)
          while (true) {
            const { value, done } = await abortable(reader.read(), ctl.signal);
            if (done) break;
            size += value.byteLength;
            if (size > 8 * 1024 * 1024)
              throw new Error("Voice response too large");
            chunks.push(value);
          }
        const body = new Uint8Array(size);
        let offset = 0;
        for (const chunk of chunks) {
          body.set(chunk, offset);
          offset += chunk.length;
        }
        return new Response([204, 205, 304].includes(r.status) ? null : body, {
          status: r.status,
          statusText: r.statusText,
          headers: r.headers,
        });
      } catch (e) {
        if (ctl.signal.aborted) throw ctl.signal.reason;
        last = e;
      } finally {
        void reader?.cancel().catch(() => {});
      }
    }
    throw last;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

export function abortable<T>(
  promise: Promise<T>,
  signal: AbortSignal,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    if (signal.aborted) {
      void promise.catch(() => {});
      reject(signal.reason);
      return;
    }
    signal.addEventListener("abort", abort, { once: true });
    promise
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", abort));
  });
}
