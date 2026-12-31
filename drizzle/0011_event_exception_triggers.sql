CREATE TRIGGER event_exceptions_set_updated_at BEFORE UPDATE ON event_exceptions
FOR EACH ROW EXECUTE FUNCTION set_updated_at();
