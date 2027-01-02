-- A repeated timestamp can discard part of a frame. Only a wholly missing frame contributes to frames.
ALTER TABLE telemetry_gap ADD COLUMN conflicting_samples BIGINT CHECK (conflicting_samples > 0);
