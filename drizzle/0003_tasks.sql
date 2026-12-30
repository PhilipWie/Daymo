CREATE TYPE "public"."task_priority" AS ENUM('none', 'low', 'medium', 'high');--> statement-breakpoint
CREATE TABLE "audit_log" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "audit_log_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"change_id" uuid NOT NULL,
	"actor" text NOT NULL,
	"token_id" uuid,
	"action" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"before" jsonb,
	"after" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "audit_log_seq_unique" UNIQUE("seq"),
	CONSTRAINT "audit_log_actor_check" CHECK ("audit_log"."actor" in ('ui', 'mcp', 'system')),
	CONSTRAINT "audit_log_action_check" CHECK ("audit_log"."action" in ('create', 'update', 'complete', 'reopen', 'move', 'trash', 'restore', 'archive', 'unarchive', 'delete')),
	CONSTRAINT "audit_log_entity_type_check" CHECK ("audit_log"."entity_type" in ('task', 'project', 'tag'))
);
--> statement-breakpoint
CREATE TABLE "projects" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"name" text NOT NULL,
	"color" text NOT NULL,
	"position" numeric NOT NULL,
	"archived_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "projects_name_check" CHECK (length(btrim("projects"."name")) > 0),
	CONSTRAINT "projects_color_check" CHECK ("projects"."color" ~ '^#[0-9a-f]{6}$')
);
--> statement-breakpoint
CREATE TABLE "tags" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"name" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tags_name_check" CHECK (length(btrim(name)) > 0)
);
--> statement-breakpoint
CREATE TABLE "task_tags" (
	"task_id" uuid NOT NULL,
	"tag_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_tags_task_id_tag_id_pk" PRIMARY KEY("task_id","tag_id")
);
--> statement-breakpoint
CREATE TABLE "tasks" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"title" text NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"priority" "task_priority" DEFAULT 'none' NOT NULL,
	"due_date" date,
	"due_time" time,
	"project_id" uuid,
	"parent_id" uuid,
	"estimate_minutes" integer,
	"position" numeric NOT NULL,
	"completed_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	"trashed_with" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"is_subtask" boolean GENERATED ALWAYS AS (parent_id is not null) STORED NOT NULL,
	"parent_is_subtask" boolean GENERATED ALWAYS AS (false) STORED NOT NULL,
	CONSTRAINT "tasks_id_is_subtask_unique" UNIQUE("id","is_subtask"),
	CONSTRAINT "tasks_title_check" CHECK (length(btrim("tasks"."title")) > 0),
	CONSTRAINT "tasks_status_check" CHECK ("tasks"."status" in ('open', 'completed')),
	CONSTRAINT "tasks_completed_at_check" CHECK (("tasks"."status" = 'completed') = ("tasks"."completed_at" is not null)),
	CONSTRAINT "tasks_due_time_check" CHECK ("tasks"."due_time" is null or "tasks"."due_date" is not null),
	CONSTRAINT "tasks_estimate_minutes_check" CHECK ("tasks"."estimate_minutes" > 0),
	CONSTRAINT "tasks_trashed_with_check" CHECK ("tasks"."trashed_with" is null or "tasks"."deleted_at" is not null)
);
--> statement-breakpoint
ALTER TABLE "task_tags" ADD CONSTRAINT "task_tags_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_tags" ADD CONSTRAINT "task_tags_tag_id_tags_id_fk" FOREIGN KEY ("tag_id") REFERENCES "public"."tags"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_parent_fk" FOREIGN KEY ("parent_id","parent_is_subtask") REFERENCES "public"."tasks"("id","is_subtask") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_log_change_id_index" ON "audit_log" USING btree ("change_id");--> statement-breakpoint
CREATE INDEX "audit_log_entity_index" ON "audit_log" USING btree ("entity_type","entity_id");--> statement-breakpoint
CREATE INDEX "audit_log_created_at_index" ON "audit_log" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "projects_position_index" ON "projects" USING btree ("position");--> statement-breakpoint
CREATE UNIQUE INDEX "tags_name_unique" ON "tags" USING btree (normalize(casefold(normalize(name, NFC) collate "pg_unicode_fast"), NFC));--> statement-breakpoint
CREATE INDEX "task_tags_tag_id_index" ON "task_tags" USING btree ("tag_id");--> statement-breakpoint
CREATE INDEX "tasks_project_id_position_index" ON "tasks" USING btree ("project_id","position");--> statement-breakpoint
CREATE INDEX "tasks_parent_id_position_index" ON "tasks" USING btree ("parent_id","position");--> statement-breakpoint
CREATE INDEX "tasks_trashed_with_index" ON "tasks" USING btree ("trashed_with");