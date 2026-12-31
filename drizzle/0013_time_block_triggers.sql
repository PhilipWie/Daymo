CREATE TRIGGER time_blocks_set_updated_at BEFORE UPDATE ON time_blocks
FOR EACH ROW EXECUTE FUNCTION set_updated_at('versioned');
