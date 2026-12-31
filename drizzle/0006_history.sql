ALTER TABLE "audit_log" ADD COLUMN "undo_of" uuid;--> statement-breakpoint
CREATE INDEX "audit_log_undo_of_index" ON "audit_log" USING btree ("undo_of") WHERE "audit_log"."undo_of" is not null;