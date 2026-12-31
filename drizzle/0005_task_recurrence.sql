ALTER TABLE "tasks" ADD COLUMN "recurrence_rule" text;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "recurrence_start" date;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "previous_id" uuid;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_previous_fk" FOREIGN KEY ("previous_id") REFERENCES "public"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_previous_id_unique" UNIQUE("previous_id");--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_previous_id_check" CHECK ("tasks"."previous_id" <> "tasks"."id");--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_recurrence_start_check" CHECK (("tasks"."recurrence_rule" is null) = ("tasks"."recurrence_start" is null));--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_recurrence_due_date_check" CHECK ("tasks"."recurrence_rule" is null or "tasks"."due_date" is not null);--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_recurrence_top_level_check" CHECK ("tasks"."recurrence_rule" is null or "tasks"."parent_id" is null);