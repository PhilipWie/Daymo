CREATE TABLE "event_exceptions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"event_id" uuid NOT NULL,
	"occurrence_date" date NOT NULL,
	"cancelled" boolean DEFAULT false NOT NULL,
	"title" text,
	"notes" text,
	"all_day" boolean,
	"starts_at" timestamp with time zone,
	"ends_at" timestamp with time zone,
	"timezone" text,
	"start_date" date,
	"end_date" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "event_exceptions_occurrence_unique" UNIQUE("event_id","occurrence_date"),
	CONSTRAINT "event_exceptions_title_check" CHECK (length(btrim("event_exceptions"."title")) > 0),
	CONSTRAINT "event_exceptions_content_check" CHECK (case when "event_exceptions"."cancelled"
        then num_nonnulls("event_exceptions"."title", "event_exceptions"."notes", "event_exceptions"."all_day") = 0
        else num_nonnulls("event_exceptions"."title", "event_exceptions"."notes", "event_exceptions"."all_day") > 0
        end),
	CONSTRAINT "event_exceptions_form_check" CHECK (case
        when "event_exceptions"."all_day" is null
        then num_nonnulls("event_exceptions"."starts_at", "event_exceptions"."ends_at", "event_exceptions"."timezone",
          "event_exceptions"."start_date", "event_exceptions"."end_date") = 0
        when "event_exceptions"."all_day"
        then num_nulls("event_exceptions"."starts_at", "event_exceptions"."ends_at", "event_exceptions"."timezone") = 3
          and num_nonnulls("event_exceptions"."start_date", "event_exceptions"."end_date") = 2
        else num_nonnulls("event_exceptions"."starts_at", "event_exceptions"."ends_at", "event_exceptions"."timezone") = 3
          and num_nulls("event_exceptions"."start_date", "event_exceptions"."end_date") = 2
        end),
	CONSTRAINT "event_exceptions_ends_at_check" CHECK ("event_exceptions"."ends_at" >= "event_exceptions"."starts_at"),
	CONSTRAINT "event_exceptions_end_date_check" CHECK ("event_exceptions"."end_date" >= "event_exceptions"."start_date")
);
--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "recurrence_last_day" date;--> statement-breakpoint
ALTER TABLE "event_exceptions" ADD CONSTRAINT "event_exceptions_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "events_series_index" ON "events" USING btree ("recurrence_last_day") WHERE "events"."recurrence_rule" is not null and "events"."deleted_at" is null;