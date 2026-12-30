-- The triggers that pass the argument `versioned` also count `version` up, which
-- tells a service whether an item changed since the caller saw it. Their
-- `updated_at` is the time of the write and never moves backwards: `now()` is the
-- start of the transaction, which can be before an action that ran first.
CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_NARGS > 0 THEN
    NEW.updated_at := greatest(clock_timestamp(), OLD.updated_at);
    NEW.version := OLD.version + 1;
  ELSE
    NEW.updated_at := now();
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER projects_set_updated_at BEFORE UPDATE ON projects
FOR EACH ROW EXECUTE FUNCTION set_updated_at('versioned');
--> statement-breakpoint
CREATE TRIGGER tasks_set_updated_at BEFORE UPDATE ON tasks
FOR EACH ROW EXECUTE FUNCTION set_updated_at('versioned');
--> statement-breakpoint
CREATE TRIGGER tags_set_updated_at BEFORE UPDATE ON tags
FOR EACH ROW EXECUTE FUNCTION set_updated_at('versioned');
