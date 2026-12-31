CREATE TABLE "calendars" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"name" text NOT NULL,
	"color" text NOT NULL,
	"provider" text DEFAULT 'local' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "calendars_name_check" CHECK (length(btrim("calendars"."name")) > 0),
	CONSTRAINT "calendars_color_check" CHECK ("calendars"."color" ~ '^#[0-9a-f]{6}$'),
	CONSTRAINT "calendars_provider_check" CHECK ("calendars"."provider" in ('local'))
);
--> statement-breakpoint
CREATE TABLE "events" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"calendar_id" uuid NOT NULL,
	"title" text NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"all_day" boolean NOT NULL,
	"starts_at" timestamp with time zone,
	"ends_at" timestamp with time zone,
	"timezone" text,
	"start_date" date,
	"end_date" date,
	"recurrence_rule" text,
	"external_id" text,
	"external_etag" text,
	"deleted_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "events_title_check" CHECK (length(btrim("events"."title")) > 0),
	CONSTRAINT "events_form_check" CHECK (case when "events"."all_day"
        then num_nulls("events"."starts_at", "events"."ends_at", "events"."timezone") = 3
          and num_nonnulls("events"."start_date", "events"."end_date") = 2
        else num_nonnulls("events"."starts_at", "events"."ends_at", "events"."timezone") = 3
          and num_nulls("events"."start_date", "events"."end_date") = 2
        end),
	CONSTRAINT "events_ends_at_check" CHECK ("events"."ends_at" >= "events"."starts_at"),
	CONSTRAINT "events_end_date_check" CHECK ("events"."end_date" >= "events"."start_date")
);
--> statement-breakpoint
ALTER TABLE "audit_log" DROP CONSTRAINT "audit_log_entity_type_check";--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_calendar_id_calendars_id_fk" FOREIGN KEY ("calendar_id") REFERENCES "public"."calendars"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "events_timed_range_index" ON "events" USING btree ("ends_at","starts_at") WHERE "events"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "events_day_range_index" ON "events" USING btree ("end_date","start_date") WHERE "events"."deleted_at" is null;--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_entity_type_check" CHECK ("audit_log"."entity_type" in ('task', 'project', 'tag', 'event'));