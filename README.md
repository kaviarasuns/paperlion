# PaperLion

Paper trading on virtual money, built around replaying one past market session bar by bar.

This is step 1 of the build: the engine and a replay screen running on **synthetic fixture
prices**. There is no market data, no Kite connection and no accounts yet.

## Run it

Needs Node 24.22.1 (see `.node-version`), pnpm 10 via corepack, and Docker for Postgres.

```sh
corepack enable
pnpm install
pnpm dev
```

`pnpm dev` starts Postgres, applies migrations, then runs the API and the web app.

Open http://127.0.0.1:5173. The API listens on http://127.0.0.1:4000 and Postgres on
127.0.0.1:5433. All three bind to loopback only.

Sessions, orders and fills are saved in Postgres, so a session survives an API restart.
`pnpm db:reset` wipes the database and recreates it empty.

After changing `apps/api/src/db/schema.ts`, run `pnpm --filter @paperlion/api db:generate`
to write a new migration.

## Checks

```sh
pnpm exec vp fmt --check
pnpm exec vp lint
pnpm -r typecheck
pnpm -r test
```

The Postgres session store tests are skipped unless `TEST_DATABASE_URL` is set. To run them
against the local container:

```sh
TEST_DATABASE_URL=postgres://paperlion:paperlion@127.0.0.1:5433/paperlion pnpm -r test
```

## Layout

| Path | What it holds |
|---|---|
| `packages/contracts` | Shared types, errors and the RPC contract |
| `packages/client` | Browser RPC client |
| `apps/api/src/engine` | Order simulator, charges, portfolio. Pure functions, no I/O |
| `apps/api/src/market` | `PriceSource` and the fixture implementation |
| `apps/api/src/replay` | Replay session: clock, store, RPC handlers |
| `apps/api/src/db` | Drizzle schema, database layer and migration runner |
| `apps/api/drizzle` | Generated SQL migrations |
| `apps/web` | Start page and the session screen |

## How fills work

- **Market** fills at once at the last visible close, with 5 bps of slippage against you.
- **Limit** fills when a later bar trades through the price; a gap past it fills at the open.
- **SL-M** fills at the trigger (or the open, on a gap) with slippage.
- **SL** fills at the trigger if that is inside the limit; otherwise it waits as a limit order.
- Charges follow a Zerodha-like NSE equity schedule in `apps/api/src/engine/charges.ts`.
  The rates are unverified against the current schedule.
- Intraday (MIS) needs 20% margin and allows shorting. Delivery (CNC) needs full cash and cannot short.
