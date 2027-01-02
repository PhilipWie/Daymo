CREATE TABLE "converted_dates" (
	"task_id" uuid PRIMARY KEY NOT NULL,
	"event_id" uuid NOT NULL,
	"occurrence_date" date NOT NULL
);
--> statement-breakpoint
CREATE TABLE "data_conversions" (
	"name" text PRIMARY KEY NOT NULL,
	"converted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seq" bigint NOT NULL
);
--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "last_date" date;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "skipped_dates" date[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "done_before" date;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "series_id" uuid;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "occurrence_date" date;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_series_fk" FOREIGN KEY ("series_id") REFERENCES "public"."tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tasks_day_range_index" ON "tasks" USING btree (coalesce("last_date", "due_date"),"due_date") WHERE "tasks"."due_date" is not null and "tasks"."recurrence_rule" is null and "tasks"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "tasks_series_index" ON "tasks" USING btree ("recurrence_start") WHERE "tasks"."recurrence_rule" is not null and "tasks"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "tasks_series_id_index" ON "tasks" USING btree ("series_id","occurrence_date") WHERE "tasks"."series_id" is not null;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_series_id_check" CHECK ("tasks"."series_id" <> "tasks"."id");--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_occurrence_date_check" CHECK (("tasks"."occurrence_date" is null) = ("tasks"."series_id" is null));--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_last_date_check" CHECK ("tasks"."last_date" is null or ("tasks"."due_time" is null and coalesce("tasks"."last_date" >= "tasks"."due_date", false)));--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_series_dates_check" CHECK ("tasks"."recurrence_rule" is not null or ("tasks"."done_before" is null and "tasks"."skipped_dates" = '{}'));