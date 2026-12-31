CREATE TRIGGER calendars_set_updated_at BEFORE UPDATE ON calendars
FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER events_set_updated_at BEFORE UPDATE ON events
FOR EACH ROW EXECUTE FUNCTION set_updated_at('versioned');
--> statement-breakpoint
-- The one local calendar.
INSERT INTO calendars (name, color) VALUES ('Daymo', '#64748b');
