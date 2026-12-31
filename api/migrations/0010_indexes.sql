CREATE INDEX IF NOT EXISTS ix_node_channel_key ON node ((content->>'key')) WHERE type IN ('DATA', 'COMMAND', 'VIRTUAL');
CREATE INDEX IF NOT EXISTS ix_event_active ON event (started_at) WHERE ended_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_command_log_key_sent_at ON command_log (key, sent_at DESC);
