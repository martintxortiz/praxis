ALTER TABLE event RENAME COLUMN source TO system;
UPDATE event SET system = 'Praxis' WHERE system = 'praxis';
