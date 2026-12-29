# Changelog

## Unreleased

### Added

- Every frame says when it was sent, so that Praxis can show the latency of a channel. An older API ignores it.

## 0.2.0

The API has to have the same version of this repository, because `push_batch` sends a new kind of message.

### Changed names

- The package `device` is now `praxis-device`. Write `from praxis_device import Device`.
- `register_command` is now `create_command`.
- `type` is now `data_type` in `create_channel` and `create_command`. `unit` and `data_type` need their keyword.
- `key` is now `api_key`.

### Added

- `close`, and `with Device(...) as device`. It waits until the API has stored everything, and then makes the hardware safe.
- `push_batch` sends many readings at once, each with its own time.
- `buffer_folder`, or the environment variable `PRAXIS_BUFFER_FOLDER`, keeps unsent values in a file, so that a crash does not lose them.
- `is_connected`, `last_error` and `wait_until_connected`.

### Fixed

- `on_connection_lost` runs again when a command ends after the connection was lost. Before, such a command could undo the safe state.
- A program that ended lost the values that were still on their way.
- Creating a name twice is an error. Before, the second channel replaced the first one.
- The limit for unsent values is now a size, 100 MB in memory and 1 GB in a file. Before, it was 100,000 pushes of any size.
