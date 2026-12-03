import { GEOGRAPHY_VERSION, LOCATIONS } from "./weather";
import { fetchProducts, type Batch } from "./upstream";
export type Storage = {
  sql: {
    exec(
      query: string,
      ...args: (string | number)[]
    ): Iterable<Record<string, unknown>>;
  };
  transactionSync<T>(fn: () => T): T;
  sync(): Promise<void>;
};
export type Decision = { allowed: boolean; retryAfter: number; id?: number };
const WINDOWS = [60000, 3600000, 86400000];
const MAX_LIMITS = [300, 2500, 9000];
export const QUOTA_ID = "meteoradar-upstream-budget-v1";
export const BUNDLE_COST = 4; // Policy tied to published provider revision; see docs/upstream-budget.md.
function validLimits(v: readonly number[]) {
  return (
    v.length === 3 &&
    v.every(
      (n, i) =>
        Number.isSafeInteger(n) &&
        n > 0 &&
        n <= MAX_LIMITS[i] &&
        (i === 0 || n >= v[i - 1]),
    )
  );
}
export function parseLimits(value: unknown): [number, number, number] | null {
  try {
    if (typeof value !== "string") return null;
    const o = JSON.parse(value);
    const v: [number, number, number] = [o.minute, o.hour, o.day];
    return validLimits(v) ? v : null;
  } catch {
    return null;
  }
}
function initialize(s: Storage) {
  s.sql.exec(
    "CREATE TABLE IF NOT EXISTS budget (id INTEGER PRIMARY KEY AUTOINCREMENT, started INTEGER NOT NULL, cost INTEGER NOT NULL, completed INTEGER)",
  );
  s.sql.exec(
    "CREATE TABLE IF NOT EXISTS budget_clock (id INTEGER PRIMARY KEY CHECK(id=1), last INTEGER NOT NULL, quarantined INTEGER NOT NULL)",
  );
  // Preserve any ledger from the previous local implementation as uncertain, never reset it.
  if (![...s.sql.exec("SELECT id FROM budget_clock WHERE id=1")].length) {
    s.sql.exec("INSERT INTO budget_clock VALUES(1,0,0)");
    if (
      [
        ...s.sql.exec(
          "SELECT name FROM sqlite_master WHERE type='table' AND name='reservations'",
        ),
      ].length
    )
      s.sql.exec(
        "INSERT INTO budget(started,cost) SELECT at,cost FROM reservations",
      );
    if (
      [
        ...s.sql.exec(
          "SELECT name FROM sqlite_master WHERE type='table' AND name='clock'",
        ),
      ].length
    )
      s.sql.exec(
        "UPDATE budget_clock SET last=COALESCE((SELECT last FROM clock WHERE id=1),0) WHERE id=1",
      );
  }
}
function checkClock(s: Storage, now: number) {
  const c = [
    ...s.sql.exec("SELECT last,quarantined FROM budget_clock WHERE id=1"),
  ][0];
  if (c.quarantined || !Number.isSafeInteger(now) || now < Number(c.last)) {
    s.sql.exec("UPDATE budget_clock SET quarantined=1 WHERE id=1");
    return false;
  }
  s.sql.exec("UPDATE budget_clock SET last=? WHERE id=1", now);
  return true;
}
export function reserve(
  s: Storage,
  now: number,
  limits: readonly number[],
  cost: number | null,
): Decision {
  if (
    !validLimits(limits) ||
    cost === null ||
    !Number.isSafeInteger(cost) ||
    cost <= 0 ||
    cost > limits[0]
  )
    return { allowed: false, retryAfter: 60 };
  return s.transactionSync(() => {
    initialize(s);
    if (!checkClock(s, now)) return { allowed: false, retryAfter: 60 };
    s.sql.exec(
      "DELETE FROM budget WHERE completed IS NOT NULL AND completed<=?",
      now - WINDOWS[2],
    );
    const rows = [
      ...s.sql.exec("SELECT cost,completed FROM budget ORDER BY completed"),
    ];
    let retryAfter = 0;
    for (let i = 0; i < 3; i++) {
      const pending = rows
        .filter((r) => r.completed === null)
        .reduce((n, r) => n + Number(r.cost), 0);
      if (pending + cost > limits[i]) return { allowed: false, retryAfter: 60 }; // Unknown expiry, not a promise of availability.
      const active = rows.filter(
        (r) => r.completed !== null && Number(r.completed) > now - WINDOWS[i],
      );
      let total = pending + active.reduce((n, r) => n + Number(r.cost), 0);
      for (const r of active) {
        if (total + cost <= limits[i]) break;
        retryAfter = Math.max(
          retryAfter,
          Math.ceil((Number(r.completed) + WINDOWS[i] - now) / 1000),
        );
        total -= Number(r.cost);
      }
    }
    if (retryAfter) return { allowed: false, retryAfter };
    const row = [
      ...s.sql.exec(
        "INSERT INTO budget(started,cost) VALUES(?,?) RETURNING id",
        now,
        cost,
      ),
    ][0];
    return { allowed: true, retryAfter: 0, id: Number(row.id) };
  });
}
export function complete(s: Storage, id: number, now: number): boolean {
  return s.transactionSync(() => {
    initialize(s);
    if (!checkClock(s, now)) return false;
    const row = [
      ...s.sql.exec("SELECT started,completed FROM budget WHERE id=?", id),
    ][0];
    if (!row || row.completed !== null || now < Number(row.started))
      return false;
    s.sql.exec("UPDATE budget SET completed=? WHERE id=?", now, id);
    return true;
  });
}
export class UpstreamBudget {
  constructor(
    private state: { storage: Storage },
    private env: { UPSTREAM_LIMITS?: string },
  ) {}
  async fetch(request: Request): Promise<Response> {
    const deny = () =>
      Response.json(
        { error: "upstream_budget_unavailable" },
        { status: 429, headers: { "Retry-After": "60" } },
      );
    try {
      if (
        request.method !== "POST" ||
        new URL(request.url).pathname !== "/fetch-bundle"
      )
        return new Response(null, { status: 400 });
      // Bound the internal protocol too: no URL, cost, coordinates, products or arbitrary payload.
      const reader = request.body?.getReader();
      if (!reader) return new Response(null, { status: 400 });
      let text = "",
        size = 0;
      const decoder = new TextDecoder();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.length;
          if (size > 512) return new Response(null, { status: 400 });
          text += decoder.decode(value, { stream: true });
        }
        text += decoder.decode();
      } finally {
        await reader.cancel();
      }
      const body = JSON.parse(text);
      if (
        !body ||
        Object.keys(body).sort().join(",") !== "geographyVersion,locationId" ||
        body.geographyVersion !== GEOGRAPHY_VERSION
      )
        return new Response(null, { status: 400 });
      const location = LOCATIONS.find((l) => l.id === body.locationId);
      if (!location) return new Response(null, { status: 400 });
      const limits = parseLimits(this.env.UPSTREAM_LIMITS);
      if (!limits) return deny();
      const permit = reserve(
        this.state.storage,
        Date.now(),
        limits,
        BUNDLE_COST,
      );
      await this.state.storage.sync(); // Explicit durable barrier before ANY outbound.
      if (!permit.allowed)
        return Response.json(
          { error: "upstream_budget_exhausted" },
          {
            status: 429,
            headers: { "Retry-After": String(permit.retryAfter) },
          },
        );
      const batch = await fetchProducts(location, {
        fetcher: (url, init) => fetch(url, init),
        now: () => new Date(),
      });
      if (batch.results.every((r) => r.ok || !r.uncertain)) {
        complete(this.state.storage, permit.id!, Date.now());
        await this.state.storage.sync();
      }
      return Response.json(batch);
    } catch {
      return deny();
    }
  }
}
export type BudgetNamespace = {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(request: Request): Promise<Response> };
};
export async function requestBundle(
  binding: BudgetNamespace | undefined,
  locationId: string,
): Promise<Batch> {
  const denied = (retryAfter = 60): Batch => ({
    fetchedAt: new Date().toISOString(),
    results: [
      { ok: false, code: "rate_limited", retryAfter, uncertain: true },
      { ok: false, code: "rate_limited", retryAfter, uncertain: true },
    ],
  });
  if (!binding) return denied();
  try {
    const r = await binding.get(binding.idFromName(QUOTA_ID)).fetch(
      new Request("https://quota.internal/fetch-bundle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          locationId,
          geographyVersion: GEOGRAPHY_VERSION,
        }),
      }),
    );
    if (!r.ok) {
      const seconds = Number(r.headers.get("Retry-After"));
      return denied(
        Number.isSafeInteger(seconds) && seconds > 0 ? seconds : 60,
      );
    }
    const b = (await r.json()) as Batch;
    if (
      !Number.isFinite(Date.parse(b.fetchedAt)) ||
      !Array.isArray(b.results) ||
      b.results.length !== 2 ||
      b.results.some((r) => typeof r.ok !== "boolean")
    )
      return denied();
    return b;
  } catch {
    return denied();
  }
}
