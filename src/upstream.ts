import { buildUrls, type LOCATIONS } from "./weather";
export type ProductResult =
  | { ok: true; value: unknown }
  | { ok: false; code: string; retryAfter?: number; uncertain: boolean };
export type Batch = {
  results: [ProductResult, ProductResult];
  fetchedAt: string;
};
export type Location = (typeof LOCATIONS)[number];
type Dependencies = {
  fetcher: (url: URL, init?: RequestInit) => Promise<Response>;
  now: () => Date;
  timeoutMs?: number;
};
const MAX_BODY = 1_000_000;
export class ProviderError extends Error {
  constructor(
    public code: string,
    public retryAfter?: number,
  ) {
    super(code);
  }
}
async function boundedJSON(response: Response) {
  if (Number(response.headers.get("Content-Length")) > MAX_BODY)
    throw new ProviderError("oversized");
  const reader = response.body?.getReader();
  if (!reader) throw new ProviderError("invalid_response");
  let bytes = 0,
    text = "";
  const decoder = new TextDecoder();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_BODY) throw new ProviderError("oversized");
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    return JSON.parse(text) as unknown;
  } finally {
    await reader.cancel().catch(() => {});
  }
}
async function upstream(url: URL, deps: Dependencies) {
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const work = async () => {
    const r = await deps.fetcher(url, {
      signal: abort.signal,
      headers: { Accept: "application/json" },
      redirect: "manual",
    });
    if (!r.ok) {
      const retry = r.headers.get("Retry-After");
      const seconds = retry
        ? Number.isFinite(Number(retry))
          ? Number(retry)
          : Math.ceil((Date.parse(retry) - deps.now().getTime()) / 1000)
        : undefined;
      // A response is completed only after its bounded body is consumed.
      // Error bodies need not be JSON, but transport/size failures stay uncertain.
      try {
        await boundedJSON(r);
      } catch (e) {
        if (!(e instanceof SyntaxError)) throw e;
      }
      throw new ProviderError(
        r.status === 429 ? "rate_limited" : "upstream_http",
        seconds === undefined || !Number.isFinite(seconds)
          ? undefined
          : Math.min(86400, Math.max(1, seconds)),
      );
    }
    return boundedJSON(r);
  };
  try {
    return await Promise.race([
      work(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          abort.abort();
          reject(new ProviderError("timeout"));
        }, deps.timeoutMs ?? 8000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchProducts(
  location: Location,
  deps: Dependencies,
): Promise<Batch> {
  const fetchedAt = deps.now().toISOString();
  const results = await Promise.all(
    buildUrls(location, new Date(fetchedAt)).map(
      async (url): Promise<ProductResult> => {
        try {
          return { ok: true, value: await upstream(url, deps) };
        } catch (e) {
          const code =
            e instanceof ProviderError ? e.code : "invalid_or_unavailable";
          return {
            ok: false,
            code,
            ...(e instanceof ProviderError && e.retryAfter
              ? { retryAfter: e.retryAfter }
              : {}),
            uncertain: !["rate_limited", "upstream_http"].includes(code),
          };
        }
      },
    ),
  );
  return { results: results as [ProductResult, ProductResult], fetchedAt };
}
