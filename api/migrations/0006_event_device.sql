ALTER TABLE event ADD COLUMN device VARCHAR;
UPDATE event SET device = split_part(key, ':', 2) WHERE key LIKE '%:%';
