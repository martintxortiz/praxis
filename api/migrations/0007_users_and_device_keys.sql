-- People who can log in. `praxis-api add-user` creates them.
CREATE TABLE app_user (
    name VARCHAR(64) PRIMARY KEY,
    password_hash VARCHAR NOT NULL -- Argon2id, with its salt and settings
);

-- Browsers that are logged in. Only has a hash of each token, so a leaked backup lets nobody in. The same goes for the keys below.
CREATE TABLE user_session (
    token_hash BYTEA PRIMARY KEY,
    user_name VARCHAR(64) NOT NULL REFERENCES app_user (name) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL
);

-- One key for each device. `praxis-api add-key` creates or replaces it.
CREATE TABLE device_key (
    device VARCHAR PRIMARY KEY,
    key_hash BYTEA NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
