CREATE TABLE "time_blocks" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"task_id" uuid NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "time_blocks_ends_at_check" CHECK ("time_blocks"."ends_at" > "time_blocks"."starts_at"),
	CONSTRAINT "time_blocks_length_check" CHECK ("time_blocks"."ends_at" - "time_blocks"."starts_at" <= interval '24 hours')
);
--> statement-breakpoint
ALTER TABLE "audit_log" DROP CONSTRAINT "audit_log_entity_type_check";--> statement-breakpoint
ALTER TABLE "time_blocks" ADD CONSTRAINT "time_blocks_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "time_blocks_range_index" ON "time_blocks" USING btree ("ends_at","starts_at");--> statement-breakpoint
CREATE INDEX "time_blocks_task_index" ON "time_blocks" USING btree ("task_id","ends_at");--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_entity_type_check" CHECK ("audit_log"."entity_type" in ('task', 'project', 'tag', 'event', 'time_block'));