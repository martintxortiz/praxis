ALTER TABLE device_key RENAME TO api_key;
ALTER TABLE api_key RENAME COLUMN device TO name;
