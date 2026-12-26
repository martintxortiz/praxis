-- Events belong to a system, such as "Propulsion", and not to what noticed them.
ALTER TABLE event RENAME COLUMN source TO system;
UPDATE event SET system = 'Praxis' WHERE system = 'praxis';
