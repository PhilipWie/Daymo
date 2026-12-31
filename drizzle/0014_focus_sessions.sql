CREATE TABLE "focus_sessions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"task_id" uuid,
	"kind" text NOT NULL,
	"status" text NOT NULL,
	"planned_seconds" integer NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"paused_at" timestamp with time zone,
	"paused_seconds" integer DEFAULT 0 NOT NULL,
	"ended_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "focus_sessions_kind_check" CHECK ("focus_sessions"."kind" in ('focus', 'short_break', 'long_break')),
	CONSTRAINT "focus_sessions_status_check" CHECK ("focus_sessions"."status" in ('running', 'paused', 'completed', 'cancelled')),
	CONSTRAINT "focus_sessions_task_check" CHECK ("focus_sessions"."kind" = 'focus' or "focus_sessions"."task_id" is null),
	CONSTRAINT "focus_sessions_planned_check" CHECK ("focus_sessions"."planned_seconds" between 1 and 10800),
	CONSTRAINT "focus_sessions_paused_seconds_check" CHECK ("focus_sessions"."paused_seconds" >= 0),
	CONSTRAINT "focus_sessions_paused_at_check" CHECK (("focus_sessions"."status" = 'paused') = ("focus_sessions"."paused_at" is not null)),
	CONSTRAINT "focus_sessions_ended_at_check" CHECK (("focus_sessions"."status" in ('completed', 'cancelled')) = ("focus_sessions"."ended_at" is not null)),
	CONSTRAINT "focus_sessions_times_check" CHECK (coalesce("focus_sessions"."ended_at", "focus_sessions"."paused_at") - "focus_sessions"."started_at" >= make_interval(secs => "focus_sessions"."paused_seconds"))
);
--> statement-breakpoint
ALTER TABLE "audit_log" DROP CONSTRAINT "audit_log_entity_type_check";--> statement-breakpoint
ALTER TABLE "focus_sessions" ADD CONSTRAINT "focus_sessions_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "focus_sessions_active_unique" ON "focus_sessions" USING btree ((true)) WHERE "focus_sessions"."status" in ('running', 'paused');--> statement-breakpoint
CREATE INDEX "focus_sessions_started_at_index" ON "focus_sessions" USING btree ("started_at");--> statement-breakpoint
CREATE INDEX "focus_sessions_task_index" ON "focus_sessions" USING btree ("task_id");--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_entity_type_check" CHECK ("audit_log"."entity_type" in ('task', 'project', 'tag', 'event', 'time_block', 'focus_session'));