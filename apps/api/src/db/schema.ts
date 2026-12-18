import type { ChargeBreakup } from "@paperlion/contracts";
import {
  boolean,
  date,
  doublePrecision,
  foreignKey,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

const side = () => text("side", { enum: ["BUY", "SELL"] }).notNull();
const product = () => text("product", { enum: ["CNC", "MIS"] }).notNull();

// Rupee amounts are double precision, not numeric: the engine computes in JS
// numbers, and a session must read back exactly as it was saved.

export const replaySession = pgTable("replay_session", {
  id: text("id").primaryKey(),
  instrumentId: text("instrument_id").notNull(),
  instrumentName: text("instrument_name").notNull(),
  tradingDate: date("trading_date", { mode: "string" }).notNull(),
  mode: text("mode", { enum: ["blind", "practice"] }).notNull(),
  status: text("status", { enum: ["running", "finished"] }).notNull(),
  /** How many bars of the day the clock has reached. */
  cursor: integer("cursor").notNull(),
  startingCash: doublePrecision("starting_cash").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const replayOrder = pgTable(
  "replay_order",
  {
    sessionId: text("session_id")
      .notNull()
      .references(() => replaySession.id, { onDelete: "cascade" }),
    id: text("id").notNull(),
    /** Position in the session's order list, oldest first. */
    seq: integer("seq").notNull(),
    side: side(),
    product: product(),
    type: text("type", { enum: ["MARKET", "LIMIT", "SL", "SL-M"] }).notNull(),
    qty: integer("qty").notNull(),
    price: doublePrecision("price"),
    triggerPrice: doublePrecision("trigger_price"),
    status: text("status", { enum: ["open", "filled", "cancelled"] }).notNull(),
    triggered: boolean("triggered").notNull(),
    placedAtMinute: integer("placed_at_minute").notNull(),
  },
  (t) => [primaryKey({ columns: [t.sessionId, t.id] })],
);

/** Append-only: a fill is never changed once written. */
export const replayFill = pgTable(
  "replay_fill",
  {
    sessionId: text("session_id").notNull(),
    /** Position in the session's fill list, oldest first. */
    seq: integer("seq").notNull(),
    orderId: text("order_id").notNull(),
    side: side(),
    product: product(),
    qty: integer("qty").notNull(),
    price: doublePrecision("price").notNull(),
    slippage: doublePrecision("slippage").notNull(),
    charges: jsonb("charges").$type<ChargeBreakup>().notNull(),
    minute: integer("minute").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.sessionId, t.seq] }),
    foreignKey({
      columns: [t.sessionId, t.orderId],
      foreignColumns: [replayOrder.sessionId, replayOrder.id],
    }).onDelete("cascade"),
  ],
);
