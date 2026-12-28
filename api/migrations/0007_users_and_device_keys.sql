CREATE TABLE app_user (
    name VARCHAR(64) PRIMARY KEY,
    password_hash VARCHAR NOT NULL
);

CREATE TABLE user_session (
    token_hash BYTEA PRIMARY KEY,
    user_name VARCHAR(64) NOT NULL REFERENCES app_user (name) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE device_key (
    device VARCHAR PRIMARY KEY,
    key_hash BYTEA NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
