-- Which device an event is about, to show it next to the text. Empty when it is about Praxis itself.
ALTER TABLE event ADD COLUMN device VARCHAR;
-- The keys of what Praxis noticed about a device end with its ID, such as "connection:1000000001". No channel has a colon in its name.
UPDATE event SET device = split_part(key, ':', 2) WHERE key LIKE '%:%';
