CREATE TABLE "replay_fill" (
	"session_id" text,
	"seq" integer,
	"order_id" text NOT NULL,
	"side" text NOT NULL,
	"product" text NOT NULL,
	"qty" integer NOT NULL,
	"price" double precision NOT NULL,
	"slippage" double precision NOT NULL,
	"charges" jsonb NOT NULL,
	"minute" integer NOT NULL,
	CONSTRAINT "replay_fill_pkey" PRIMARY KEY("session_id","seq")
);
--> statement-breakpoint
CREATE TABLE "replay_order" (
	"session_id" text,
	"id" text,
	"seq" integer NOT NULL,
	"side" text NOT NULL,
	"product" text NOT NULL,
	"type" text NOT NULL,
	"qty" integer NOT NULL,
	"price" double precision,
	"trigger_price" double precision,
	"status" text NOT NULL,
	"triggered" boolean NOT NULL,
	"placed_at_minute" integer NOT NULL,
	CONSTRAINT "replay_order_pkey" PRIMARY KEY("session_id","id")
);
--> statement-breakpoint
CREATE TABLE "replay_session" (
	"id" text PRIMARY KEY,
	"instrument_id" text NOT NULL,
	"instrument_name" text NOT NULL,
	"trading_date" date NOT NULL,
	"mode" text NOT NULL,
	"status" text NOT NULL,
	"cursor" integer NOT NULL,
	"starting_cash" double precision NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "replay_fill" ADD CONSTRAINT "replay_fill_session_id_order_id_replay_order_session_id_id_fkey" FOREIGN KEY ("session_id","order_id") REFERENCES "replay_order"("session_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "replay_order" ADD CONSTRAINT "replay_order_session_id_replay_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "replay_session"("id") ON DELETE CASCADE;