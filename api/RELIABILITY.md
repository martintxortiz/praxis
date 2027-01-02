# Storage and recovery

## Monitor the API

Docker runs `/praxis-api live`. The command prints the health report and succeeds while the API answers. This keeps the proxy connected when PostgreSQL stops accepting writes.

Run `/praxis-api health` for a storage alert. It exits with an error when the API cannot answer or reports degraded storage. An HTTP monitor can read `GET /api/v1/health`. Check the `status` field even when the response has status code 200.

* `is_storing` becomes false after a failed telemetry write or a write that takes five seconds. Without telemetry, the API asks the database once a second and reports one that does not answer within five seconds.
* `queued_samples` counts samples that still await confirmation. A growing queue after PostgreSQL returns calls for a check of the write rate and free disk space.
* `is_journaling` becomes false if the API cannot write the journal or deliver its records to PostgreSQL. The API raises one alert for a disk that fails and another for a database that refuses or delays the records. Check the API log for the failed operation.

## Keep the journal across deployments

Docker Compose mounts the `api_journal` volume at `/var/lib/praxis`. Keep that volume with its database. The container runs as user 65532 and needs write access. Only one API process can own a journal directory. When you run the binary outside Docker, set `PRAXIS_JOURNAL_DIR` or keep the default `.praxis-journal` in the working directory.

The API writes every target of a command to one line and syncs the file before dispatch. It refuses the command with HTTP 503 if the disk does not confirm the line within five seconds. It writes answers to the file before it reports them, and syncs them after that. A kill of the API loses no answer. A power cut may lose the answers of the last moments, and those commands then have the result unknown. One line holds all event changes for a telemetry frame and its session progress. The device gets the acknowledgement of that frame after the sync. The API delivers complete lines to PostgreSQL in order. A restart repeats delivery with the same record identifiers. It never sends a command to the device again. If the device ran a command but the API has no durable answer, the result stays unknown.

The API removes a partial final line at startup and logs the byte count. A malformed complete line or a missing segment between two files stops startup. Preserve the files and inspect the log before repairing the journal.

If PostgreSQL refuses a single record because of its content, the API appends it to `rejected.log` in the journal folder, raises a critical event and delivers the later records. Nothing deletes that file.

If a disk write fails, the API refuses new commands with HTTP 503. It reports an unknown result if it cannot save an answer. It retries up to 8 MiB of unsaved answers, events and clock offsets in memory. Devices that send events wait for acknowledgements until the disk accepts the records. Restore space before restarting the API. A process kill loses records that exist only in memory. If the buffer fills, or the disk reports an error during a sync, the API logs the loss. It then refuses commands, holds the acknowledgements of devices that send events, and keeps the alert active until restart. Repair the disk and restart the API.

## Recover telemetry

The recorder reserves a budget of 250 million bytes for queued messages in memory. It writes overflow to temporary files in the API container. Allow disk space there as well as on the journal volume. PostgreSQL must commit a frame before the device gets an acknowledgement. Devices must retain unconfirmed frames for replay after a disconnect. If a temporary file fails, the API closes the affected connection so the device can resend.

Use a unique session identifier for each device run. Keep that identifier on reconnect and set `live_from` to the first live sequence number. Without a session, the API warns the operator and uses the first sequence on each connection as its starting point. It cannot infer losses between connections. For an explicit replay without a session, the API treats a matching device, channel, time and value as a resend. A clock step that repeats all these fields is indistinguishable from a resend.

The recorder limits a transaction to eight calendar days. For data more than 180 days away, it uses a 90 day interval for new TimescaleDB chunks. It restores the configured interval in the same transaction. Existing chunks keep their boundaries.

When an administrator deletes recorded samples, Praxis keeps commands, events and telemetry loss reports. The same rule applies to deletion through the archive.
