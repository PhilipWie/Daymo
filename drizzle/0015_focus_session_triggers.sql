CREATE TRIGGER focus_sessions_set_updated_at BEFORE UPDATE ON focus_sessions
FOR EACH ROW EXECUTE FUNCTION set_updated_at('versioned');
