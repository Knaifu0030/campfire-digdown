CREATE TABLE "replays" (
	"hash" varchar(64) PRIMARY KEY NOT NULL,
	"replay_hash" varchar(64) NOT NULL,
	"player_id" varchar(36) NOT NULL,
	"board" varchar(16) NOT NULL,
	"date" varchar(10) DEFAULT '' NOT NULL,
	"score" integer NOT NULL,
	"depth" integer NOT NULL,
	"gems" integer NOT NULL,
	"best_combo" integer NOT NULL,
	"ticks" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "scores" (
	"id" serial PRIMARY KEY NOT NULL,
	"board" varchar(16) NOT NULL,
	"date" varchar(10) DEFAULT '' NOT NULL,
	"player_id" varchar(36) NOT NULL,
	"name" varchar(64) NOT NULL,
	"score" integer NOT NULL,
	"depth" integer NOT NULL,
	"gems" integer NOT NULL,
	"best_combo" integer NOT NULL,
	"ticks" integer NOT NULL,
	"seed" bigint NOT NULL,
	"rules_version" varchar(16) NOT NULL,
	"replay_hash" varchar(64) NOT NULL,
	"replay" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "replays_replay_hash_idx" ON "replays" USING btree ("replay_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "scores_board_date_player_uq" ON "scores" USING btree ("board","date","player_id");--> statement-breakpoint
CREATE INDEX "scores_board_date_rank_idx" ON "scores" USING btree ("board","date","score" DESC NULLS LAST,"created_at","id");