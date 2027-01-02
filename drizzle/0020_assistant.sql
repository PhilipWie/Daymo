CREATE TABLE "assistant_settings" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"encrypted_key" text,
	"key_last4" text,
	"model" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assistant_settings_key_check" CHECK (("assistant_settings"."encrypted_key" is null) = ("assistant_settings"."key_last4" is null))
);
--> statement-breakpoint
ALTER TABLE "audit_log" DROP CONSTRAINT "audit_log_actor_check";--> statement-breakpoint
ALTER TABLE "assistant_settings" ADD CONSTRAINT "assistant_settings_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_actor_check" CHECK ("audit_log"."actor" in ('ui', 'mcp', 'system', 'assistant'));
--> statement-breakpoint
CREATE TRIGGER assistant_settings_set_updated_at BEFORE UPDATE ON assistant_settings
FOR EACH ROW EXECUTE FUNCTION set_updated_at();
