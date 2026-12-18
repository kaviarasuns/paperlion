import type { InstrumentId, OrderId, SessionId } from "@paperlion/contracts";
import { eq, sql } from "drizzle-orm";
import { Effect, Layer } from "effect";
import { Database } from "../db/database.ts";
import * as t from "../db/schema.ts";
import { type SessionRecord, SessionStore } from "./session-store.ts";

/**
 * Rows per INSERT. Postgres allows at most 32,767 bind parameters in one statement,
 * and an order row uses 12, so a long session must be written in several statements.
 */
const ROWS_PER_INSERT = 1_000;

const chunks = <A>(rows: ReadonlyArray<A>): Array<Array<A>> =>
  Array.from({ length: Math.ceil(rows.length / ROWS_PER_INSERT) }, (_, i) =>
    rows.slice(i * ROWS_PER_INSERT, (i + 1) * ROWS_PER_INSERT),
  );

export const SessionStoreDrizzle = Layer.effect(
  SessionStore,
  Effect.gen(function* () {
    const db = yield* Database;
    // The store is infallible to callers; a database failure is a defect.
    const run = <A, E>(query: Effect.Effect<A, E>) => query.pipe(Effect.orDie);

    return SessionStore.of({
      find: (id) =>
        run(
          Effect.gen(function* () {
            const [session] = yield* db
              .select()
              .from(t.replaySession)
              .where(eq(t.replaySession.id, id));
            if (session === undefined) return null;
            const orders = yield* db
              .select()
              .from(t.replayOrder)
              .where(eq(t.replayOrder.sessionId, id))
              .orderBy(t.replayOrder.seq);
            const fills = yield* db
              .select()
              .from(t.replayFill)
              .where(eq(t.replayFill.sessionId, id))
              .orderBy(t.replayFill.seq);
            const record: SessionRecord = {
              id: session.id as SessionId,
              instrumentId: session.instrumentId as InstrumentId,
              instrumentName: session.instrumentName,
              date: session.tradingDate,
              mode: session.mode,
              status: session.status,
              cursor: session.cursor,
              startingCash: session.startingCash,
              book: {
                orders: orders.map((o) => ({
                  id: o.id as OrderId,
                  side: o.side,
                  product: o.product,
                  type: o.type,
                  qty: o.qty,
                  price: o.price,
                  triggerPrice: o.triggerPrice,
                  status: o.status,
                  triggered: o.triggered,
                  placedAtMinute: o.placedAtMinute,
                })),
                fills: fills.map((f) => ({
                  orderId: f.orderId as OrderId,
                  side: f.side,
                  product: f.product,
                  qty: f.qty,
                  price: f.price,
                  slippage: f.slippage,
                  charges: f.charges,
                  minute: f.minute,
                })),
              },
            };
            return record;
          }),
        ),

      save: (record) =>
        run(
          db.transaction((tx) =>
            Effect.gen(function* () {
              yield* tx
                .insert(t.replaySession)
                .values({
                  id: record.id,
                  instrumentId: record.instrumentId,
                  instrumentName: record.instrumentName,
                  tradingDate: record.date,
                  mode: record.mode,
                  status: record.status,
                  cursor: record.cursor,
                  startingCash: record.startingCash,
                })
                .onConflictDoUpdate({
                  target: t.replaySession.id,
                  set: { status: record.status, cursor: record.cursor, updatedAt: sql`now()` },
                });

              const orders = record.book.orders.map((o, seq) => ({
                ...o,
                sessionId: record.id,
                seq,
              }));
              for (const rows of chunks(orders)) {
                yield* tx
                  .insert(t.replayOrder)
                  .values(rows)
                  .onConflictDoUpdate({
                    target: [t.replayOrder.sessionId, t.replayOrder.id],
                    // The engine only ever changes these two fields of an order.
                    set: { status: sql`excluded.status`, triggered: sql`excluded.triggered` },
                  });
              }

              // Fills are append-only, so rows already saved are skipped.
              const fills = record.book.fills.map((f, seq) => ({
                ...f,
                sessionId: record.id,
                seq,
              }));
              for (const rows of chunks(fills)) {
                yield* tx.insert(t.replayFill).values(rows).onConflictDoNothing();
              }
            }),
          ),
        ),
    });
  }),
);
