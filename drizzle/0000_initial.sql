CREATE TABLE "sessions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"last_used_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sessions_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"singleton" boolean DEFAULT true NOT NULL,
	"username" text NOT NULL,
	"password_hash" text NOT NULL,
	"timezone" text DEFAULT 'Europe/Berlin' NOT NULL,
	"locale" text DEFAULT 'de' NOT NULL,
	"focus_minutes" integer DEFAULT 25 NOT NULL,
	"short_break_minutes" integer DEFAULT 5 NOT NULL,
	"long_break_minutes" integer DEFAULT 15 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_singleton_unique" UNIQUE("singleton"),
	CONSTRAINT "users_singleton_check" CHECK ("users"."singleton"),
	CONSTRAINT "users_username_check" CHECK (length(btrim("users"."username")) > 0),
	CONSTRAINT "users_timezone_check" CHECK (length(btrim("users"."timezone")) > 0),
	CONSTRAINT "users_locale_check" CHECK ("users"."locale" in ('de', 'en')),
	CONSTRAINT "users_focus_minutes_check" CHECK ("users"."focus_minutes" between 1 and 180),
	CONSTRAINT "users_short_break_minutes_check" CHECK ("users"."short_break_minutes" between 1 and 60),
	CONSTRAINT "users_long_break_minutes_check" CHECK ("users"."long_break_minutes" between 1 and 120)
);
--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sessions_user_id_index" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "sessions_expires_at_index" ON "sessions" USING btree ("expires_at");