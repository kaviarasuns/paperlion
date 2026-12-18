import { PgClient } from "@effect/sql-pg";
import * as PgDrizzle from "drizzle-orm/effect-postgres";
import { Context, Effect, Layer } from "effect";
import { DatabaseUrl } from "../config.ts";

const makeDatabase = PgDrizzle.makeWithDefaults();

export class Database extends Context.Service<Database, Effect.Success<typeof makeDatabase>>()(
  "Database",
) {}

/** Drizzle over whichever Postgres client is provided. Tests supply their own. */
export const DatabaseFromPg = Layer.effect(Database, makeDatabase);

export const PgLive = PgClient.layerConfig({ url: DatabaseUrl });

export const DatabaseLive = DatabaseFromPg.pipe(Layer.provideMerge(PgLive));
