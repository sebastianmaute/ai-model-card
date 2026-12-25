-- The application account gets only the rights it needs. Users are deactivated,
-- never deleted, and history entries can only be read and added.
GRANT USAGE ON SCHEMA public TO modelcard_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON users, models, model_versions TO modelcard_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON sessions, accounts, verifications, rate_limits TO modelcard_app;--> statement-breakpoint
GRANT SELECT, INSERT ON history_entries TO modelcard_app;--> statement-breakpoint

-- The triggers also stop the owner account from changing history by accident.
CREATE FUNCTION refuse_history_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'history is append-only';
END;
$$;--> statement-breakpoint
CREATE TRIGGER history_is_append_only
  BEFORE UPDATE OR DELETE OR TRUNCATE ON history_entries
  FOR EACH STATEMENT EXECUTE FUNCTION refuse_history_change();
