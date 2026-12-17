import { PgClient } from "@effect/sql-pg";
import { describe, expect, layer } from "@effect/vitest";
import type { InstrumentId, OrderId, SessionId } from "@paperlion/contracts";
import { eq } from "drizzle-orm";
import { Effect, Layer, Redacted } from "effect";
import { randomUUID } from "node:crypto";
import { Database, DatabaseFromPg } from "../src/db/database.ts";
import { runMigrations } from "../src/db/migrate.ts";
import * as t from "../src/db/schema.ts";
import {
  applyBar,
  cancelOrder,
  DEFAULT_ENGINE_CONFIG,
  EMPTY_BOOK,
  type OrderRequest,
  placeOrder,
} from "../src/engine/order-sim.ts";
import { SessionStoreDrizzle } from "../src/replay/session-store-drizzle.ts";
import {
  type SessionRecord,
  SessionStore,
  SessionStoreInMemory,
} from "../src/replay/session-store.ts";
import { bar, flat } from "./support/bars.ts";

const config = DEFAULT_ENGINE_CONFIG;

const TEST_INSTRUMENT = "TEST:STORE" as InstrumentId;

const newRecord = (): SessionRecord => ({
  id: randomUUID() as SessionId,
  instrumentId: TEST_INSTRUMENT,
  instrumentName: "Test One",
  date: "2026-08-03",
  mode: "blind",
  status: "running",
  cursor: 15,
  startingCash: 100_000,
  book: EMPTY_BOOK,
});

const place = (record: SessionRecord, request: OrderRequest, price: number): SessionRecord => {
  const result = placeOrder(record.book, request, {
    id: randomUUID() as OrderId,
    lastBar: flat(record.cursor - 1, price),
    startingCash: record.startingCash,
    config,
  });
  if (result._tag === "rejected") throw new Error(result.reason);
  return { ...record, book: result.book };
};

const buy = (qty: number): OrderRequest => ({ side: "BUY", product: "MIS", type: "MARKET", qty });
const sellStopLimit: OrderRequest = {
  side: "SELL",
  product: "MIS",
  type: "SL",
  qty: 10,
  price: 97,
  triggerPrice: 98,
};

const contract = (name: string, storeLayer: Layer.Layer<SessionStore, unknown>) =>
  layer(storeLayer)(name, (it) => {
    it.effect("finds nothing for an unknown session", () =>
      Effect.gen(function* () {
        const store = yield* SessionStore;
        expect(yield* store.find(randomUUID() as SessionId)).toBeNull();
      }),
    );

    it.effect("reads back a new session with an empty book", () =>
      Effect.gen(function* () {
        const store = yield* SessionStore;
        const record = newRecord();
        yield* store.save(record);
        expect(yield* store.find(record.id)).toEqual(record);
      }),
    );

    it.effect("reads back orders and fills exactly, in the order they happened", () =>
      Effect.gen(function* () {
        const store = yield* SessionStore;
        let record = place(newRecord(), buy(10), 100.05);
        record = place(record, buy(7), 100.35);
        record = place(record, sellStopLimit, 100.35);
        yield* store.save(record);

        const found = yield* store.find(record.id);
        expect(found).toEqual(record);
        expect(found?.book.fills.map((f) => f.qty)).toEqual([10, 7]);
      }),
    );

    it.effect("replaces the session on a second save", () =>
      Effect.gen(function* () {
        const store = yield* SessionStore;
        const first = place(place(newRecord(), buy(10), 100), sellStopLimit, 100);
        yield* store.save(first);

        // The bar trades through the trigger but opens below the limit, so the
        // stop-limit is marked triggered and stays open.
        const triggered: SessionRecord = {
          ...first,
          cursor: first.cursor + 1,
          book: applyBar(first.book, bar(first.cursor, [96, 96.5, 95, 96]), config),
        };
        expect(triggered.book.orders.at(-1)).toMatchObject({ status: "open", triggered: true });
        yield* store.save(triggered);
        expect(yield* store.find(first.id)).toEqual(triggered);

        const filled: SessionRecord = {
          ...triggered,
          status: "finished",
          cursor: triggered.cursor + 1,
          book: applyBar(triggered.book, bar(triggered.cursor, [96, 98, 96, 97.5]), config),
        };
        expect(filled.book.fills).toHaveLength(2);
        yield* store.save(filled);
        expect(yield* store.find(first.id)).toEqual(filled);
      }),
    );

    it.effect("reads back a session with more orders than one INSERT can carry", () =>
      Effect.gen(function* () {
        const store = yield* SessionStore;
        // Placing and cancelling costs nothing, so a session can collect thousands
        // of cancelled orders; 3,000 order rows need 36,000 bind parameters.
        let record = place(newRecord(), buy(1), 100);
        for (let i = 0; i < 3_000; i++) {
          const placed = place(record, { ...buy(1), type: "LIMIT", price: 50 }, 100);
          const book = cancelOrder(placed.book, placed.book.orders.at(-1)!.id);
          if (book === null) throw new Error("order was not open");
          record = { ...placed, book };
        }
        yield* store.save(record);
        expect(yield* store.find(record.id)).toEqual(record);
      }),
    );

    it.effect("keeps sessions apart", () =>
      Effect.gen(function* () {
        const store = yield* SessionStore;
        const a = place(newRecord(), buy(10), 100);
        const b = place(newRecord(), buy(3), 250);
        yield* store.save(a);
        yield* store.save(b);
        expect(yield* store.find(a.id)).toEqual(a);
        expect(yield* store.find(b.id)).toEqual(b);
      }),
    );
  });

contract("SessionStoreInMemory", SessionStoreInMemory);

// Needs a Postgres to talk to, e.g. the one from `docker compose up`:
// TEST_DATABASE_URL=postgres://paperlion:paperlion@127.0.0.1:5433/paperlion
const testDatabaseUrl = process.env.TEST_DATABASE_URL;

describe.skipIf(testDatabaseUrl === undefined)("with Postgres", () => {
  const TestDatabase = DatabaseFromPg.pipe(
    Layer.provideMerge(PgClient.layer({ url: Redacted.make(testDatabaseUrl ?? "") })),
  );
  // Migrates first, and removes the rows these tests wrote when the suite ends.
  const Prepared = Layer.effectDiscard(
    Effect.gen(function* () {
      const db = yield* Database;
      yield* runMigrations;
      yield* Effect.addFinalizer(() =>
        db
          .delete(t.replaySession)
          .where(eq(t.replaySession.instrumentId, TEST_INSTRUMENT))
          .pipe(Effect.orDie),
      );
    }),
  );
  contract(
    "SessionStoreDrizzle",
    SessionStoreDrizzle.pipe(Layer.provide(Prepared), Layer.provide(TestDatabase)),
  );
});
