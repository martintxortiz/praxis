-- One key for each program that connects devices, and not for each device. Existing keys keep their device ID as their name.
ALTER TABLE device_key RENAME TO api_key;
ALTER TABLE api_key RENAME COLUMN device TO name;
