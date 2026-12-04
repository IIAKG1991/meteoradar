import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import {
  reserve,
  parseLimits,
  complete,
  UpstreamBudget,
  requestBundle,
  QUOTA_ID,
} from "../src/quota";
function database(path = ":memory:") {
  const db = new DatabaseSync(path);
  return {
    close: () => db.close(),
    sync: async () => {},
    sql: {
      exec(query: string, ...args: (number | string)[]) {
        const s = db.prepare(query);
        return s.all(...args);
      },
    },
    transactionSync<T>(fn: () => T): T {
      db.exec("BEGIN");
      try {
        const r = fn();
        db.exec("COMMIT");
        return r;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
  };
}
it("rejects missing, fractional, unsafe or provider-ceiling limits", () => {
  for (const value of [
    undefined,
    "{}",
    '{"minute":600,"hour":10,"day":10}',
    '{"minute":1.1,"hour":2,"day":3}',
  ])
    expect(parseLimits(value)).toBeNull();
  expect(parseLimits('{"minute":2,"hour":4,"day":6}')).toEqual([2, 4, 6]);
});
it("persists reservations across callers; no refund; rolling minute boundary", () => {
  const db = database();
  const first = reserve(db, 100000, [2, 4, 6], 2);
  expect(first.allowed).toBe(true);
  expect(complete(db, first.id!, 100000)).toBe(true);
  expect(reserve(db, 100001, [2, 4, 6], 2)).toMatchObject({
    allowed: false,
    retryAfter: 60,
  });
  const second = reserve(db, 160000, [2, 4, 6], 2);
  expect(second.allowed).toBe(true);
  complete(db, second.id!, 160000);
  expect(reserve(db, 220000, [2, 4, 6], 2)).toMatchObject({
    allowed: false,
    retryAfter: 3480,
  });
});
it("checks day window, cleans expired reservations, rejects clock rollback", () => {
  const db = database();
  const first = reserve(db, 100000, [2, 2, 2], 2);
  expect(first.allowed).toBe(true);
  complete(db, first.id!, 100000);
  expect(reserve(db, 3700000, [2, 2, 2], 2)).toMatchObject({
    allowed: false,
    retryAfter: 82800,
  });

  expect(reserve(db, 86500000, [2, 2, 2], 2).allowed).toBe(true);
  expect([...db.sql.exec("SELECT * FROM budget")]).toHaveLength(1);
});
it("fails closed for unverified cost and invalid time", () => {
  const db = database();
  for (const cost of [null, 0, -1, Infinity])
    expect(reserve(db, 100000, [2, 4, 6], cost).allowed).toBe(false);
  expect(reserve(db, NaN, [2, 4, 6], 1).allowed).toBe(false);
});
it("serializes competing callers sharing one durable ledger", async () => {
  const db = database();
  const outcomes = await Promise.all(
    Array.from({ length: 20 }, () =>
      Promise.resolve().then(() => reserve(db, 100000, [2, 4, 6], 1)),
    ),
  );
  expect(outcomes.filter((r) => r.allowed)).toHaveLength(2);
});
it("does not release permits when durable transaction fails", () => {
  const db = database();
  const broken = {
    ...db,
    transactionSync: <T>(): T => {
      throw new Error("disk failure");
    },
  };
  expect(() => reserve(broken, 100000, [2, 4, 6], 1)).toThrow("disk failure");
});
it("missing/malformed binding fails closed and sends only the fixed internal contract", async () => {
  expect((await requestBundle(undefined, "moscow")).results[0]).toMatchObject({
    ok: false,
    code: "rate_limited",
  });
  const ids: string[] = [];
  const binding = {
    idFromName: (n: string) => {
      ids.push(n);
      return n;
    },
    get: () => ({
      fetch: async (r: Request) => {
        expect(await r.json()).toMatchObject({ locationId: "moscow" });
        expect(new URL(r.url).pathname).toBe("/fetch-bundle");
        return Response.json({ allowed: true });
      },
    }),
  };
  expect((await requestBundle(binding, "moscow")).results[0].ok).toBe(false);
  expect(ids).toEqual([QUOTA_ID]);
});
it("durable barrier failure forbids outbound even with a valid reserve", async () => {
  const { GEOGRAPHY_VERSION } = await import("../src/weather");
  const db = database();
  const object = new UpstreamBudget(
    {
      storage: {
        ...db,
        sync: async () => {
          throw new Error("disk failure");
        },
      },
    },
    { UPSTREAM_LIMITS: '{"minute":4,"hour":4,"day":4}' },
  );
  const fetcher = vi
    .spyOn(globalThis, "fetch")
    .mockRejectedValue(new Error("must not fetch"));
  try {
    const r = await object.fetch(
      new Request("https://quota.internal/fetch-bundle", {
        method: "POST",
        body: JSON.stringify({
          locationId: "moscow",
          geographyVersion: GEOGRAPHY_VERSION,
        }),
      }),
    );
    expect(r.status).toBe(429);
    expect(fetcher).not.toHaveBeenCalled();
    expect(reserve(db, Date.now() + 86400001, [4, 4, 4], 4).allowed).toBe(
      false,
    );
  } finally {
    fetcher.mockRestore();
  }
});
it("completion anchors all windows and rollback quarantines durably", () => {
  const db = database();
  const r = reserve(db, 100000, [4, 4, 4], 4);
  complete(db, r.id!, 200000);
  expect(reserve(db, 86499999, [4, 4, 4], 4).allowed).toBe(false);
  expect(reserve(db, 86600000, [4, 4, 4], 4).allowed).toBe(true);
  expect(reserve(db, 86599999, [4, 4, 4], 4).allowed).toBe(false);
  expect(reserve(db, 999999999, [4, 4, 4], 4).allowed).toBe(false);
});
it("retains the ledger and clock through SQLite close/reopen", () => {
  const dir = mkdtempSync(join(tmpdir(), "meteoradar-quota-"));
  try {
    const path = join(dir, "budget.sqlite");
    const first = database(path);
    expect(reserve(first, 100000, [2, 4, 6], 2).allowed).toBe(true);
    first.close();
    const restarted = database(path);
    expect(reserve(restarted, 100001, [2, 4, 6], 2).allowed).toBe(false);
    expect(reserve(restarted, 99999, [2, 4, 6], 2).allowed).toBe(false);
    restarted.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
it("pending reservations never expire even after a day", () => {
  const db = database();
  expect(reserve(db, 100000, [4, 4, 4], 4).allowed).toBe(true);
  expect(reserve(db, 100000 + 2 * 86400000, [4, 4, 4], 4).allowed).toBe(false);
});
it("imports old reservations as pending exactly once without erasing usage", () => {
  const db = database();
  db.sql.exec("CREATE TABLE reservations(at INTEGER,cost INTEGER)");
  db.sql.exec("INSERT INTO reservations VALUES(100000,4)");
  db.sql.exec("CREATE TABLE clock(id INTEGER,last INTEGER)");
  db.sql.exec("INSERT INTO clock VALUES(1,100000)");
  expect(reserve(db, 200000, [4, 4, 4], 4).allowed).toBe(false);
  expect(reserve(db, 300000, [4, 4, 4], 4).allowed).toBe(false);
  expect([...db.sql.exec("SELECT * FROM budget")]).toHaveLength(1);
});
it("pending unknown outcome stays pending when a completion clock rolls back", () => {
  const db = database();
  const r = reserve(db, 100000, [4, 4, 4], 4);
  expect(complete(db, r.id!, 99999)).toBe(false);
  expect(reserve(db, 100000 + 86400000, [4, 4, 4], 4).allowed).toBe(false);
  expect(
    [...db.sql.exec("SELECT completed FROM budget")][0].completed,
  ).toBeNull();
});

it("new geography retains a filled singleton ledger and rejects old version/all 132 legacy IDs", async () => {
  const { GEOGRAPHY_VERSION } = await import("../src/weather");
  const metadata = (
    await import("../data/geography/raw/districts-metadata.json")
  ).default;
  const db = database();
  const prior = reserve(db, Date.now() - 1000, [4, 4, 4], 4);
  expect(prior.allowed).toBe(true);
  expect(complete(db, prior.id!, Date.now() - 1000)).toBe(true);
  const snapshot = [...db.sql.exec("SELECT * FROM budget")];
  const object = new UpstreamBudget(
    { storage: db },
    { UPSTREAM_LIMITS: '{"minute":4,"hour":4,"day":4}' },
  );
  const call = (locationId: string, geographyVersion: string) =>
    object.fetch(
      new Request("https://quota.internal/fetch-bundle", {
        method: "POST",
        body: JSON.stringify({ locationId, geographyVersion }),
      }),
    );
  const fetcher = vi
    .spyOn(globalThis, "fetch")
    .mockRejectedValue(Error("unexpected upstream"));
  try {
    expect(GEOGRAPHY_VERSION).not.toBe("osm-8b5af655cdbc8f99");
    expect((await call("osm-226149", "osm-8b5af655cdbc8f99")).status).toBe(400);
    for (const old of JSON.parse(metadata.body).elements)
      expect((await call("osm-" + old.id, GEOGRAPHY_VERSION)).status).toBe(400);
    expect((await call("osm-226149", GEOGRAPHY_VERSION)).status).toBe(429);
    expect((await call("osm-1114193", GEOGRAPHY_VERSION)).status).toBe(429);
    expect([...db.sql.exec("SELECT * FROM budget")]).toEqual(snapshot);
    expect(fetcher).not.toHaveBeenCalled();
    const identities: string[] = [];
    await requestBundle(
      {
        idFromName: (name) => {
          identities.push(name);
          return name;
        },
        get: () => ({ fetch: (r) => object.fetch(r) }),
      },
      "osm-226149",
    );
    expect(identities).toEqual(["meteoradar-upstream-budget-v1"]);
    expect([...db.sql.exec("SELECT * FROM budget")]).toEqual(snapshot);
  } finally {
    fetcher.mockRestore();
    db.close();
  }
});
