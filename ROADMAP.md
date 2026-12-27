# Roadmap to 1.0.0

Praxis 1.0.0 monitors, records and controls the ground tests of a small liquid rocket team. The first target user is Project KegRocket.

Work on one milestone at a time. A milestone is finished when its exit test passes. New ideas go to "After 1.0.0", unless a user asks for them.

| Milestone | What it proves | Exit test |
| --- | --- | --- |
| 0.1 Demo | Praxis looks and works like a tool for their rocket. | The video is sent to KegRocket. |
| 0.2 Review | Praxis is useful after a test. | You find the cause of a simulated failure with only a recorded run. |
| 0.3 Field | Praxis can record a real test without the internet. | It records real hardware for one hour without losing a sample. |
| 0.4 Control | Praxis can operate hardware safely. | A full simulated test passes, including the failures listed in 0.4. |
| 1.0.0 Release | Somebody else can use it without you. | A new user installs it and records a test with only the documentation. |

## 0.1 Demo

- [ ] **Close the public API.** Nobody can reach `api.atalase.tech` without permission. The API has no login yet, so anyone who reaches it can send commands.
- [ ] **KEG simulator.** Restore it from the parent of commit `7501312` into `simulator/keg`. It fills, pressurizes, shows thrust and vents, and it can raise an overpressure alert.
- [ ] **Acknowledge.** An alert leaves the bar once it has cleared and someone acknowledged it. Newer events never push out an alert that nobody acknowledged. `info` events are not in the bar.
- [ ] **History in the bar.** The bar shows only alerts that need action. A History switch shows the recent events that it lists today. There is no new page.
- [ ] **Hide unfinished parts.** Grid, Table, Share, Settings, Runs and the Sequence widget are not visible until they work.
- [ ] **KEG schematic.** It shows both kegs, nitrogen, all valves, and charts for tank pressure, chamber pressure and thrust.
- [ ] **Capture.** Make one main screenshot, one alert close-up and a 45 second video. Each says "Simulated data".
- [ ] **Send the message.** Ask what they use to record and review tests, and what annoys them.

Their answer may change the order of 0.2, 0.3 and 0.4. Update this file after you get it.

## 0.2 Review

- [ ] **Runs.** An operator starts, stops and names a run. The Runs panel lists them. A run stores its start, end and T0.
- [ ] **Log of a run.** An open run lists its events, commands, telemetry gaps and notes in order of time, with filters for level and text. It needs a new `GET /events`.
- [ ] **Operator notes.** A note has a time and a text, and appears in the log of the run.
- [ ] **Charts of the past.** A chart can show any time range, with zoom and pan. The history endpoint already accepts `start`, `end` and `step`.
- [ ] **Open a run.** The schematic, the charts and the log all show the time of the run.
- [ ] **Jump from the log.** A click on a line moves the charts to that moment.
- [ ] **CSV export.** One click exports the chosen channels of a run. It needs its own endpoint, because history returns at most 10,000 samples per request.

## 0.3 Field

- [ ] **Offline install.** Praxis starts on one laptop with one command and runs with the internet off.
- [ ] **CAN bridge.** A Python program turns CAN messages into channels. Ask KegRocket for their message definitions before you start.
- [ ] **Buffer on disk.** A device keeps unsent frames when its program or computer restarts. They are only in memory today.
- [ ] **Load test.** Measure how many samples per second Praxis stores without loss, on the laptop. Write the number in the README. Get the target from KegRocket.
- [ ] **Disk space.** Praxis warns before the disk is full. Automatic deletion keeps the samples of runs.
- [ ] **Tested restore.** Restore a backup into an empty database and open a run from it.

## 0.4 Control

- [ ] **Login and roles.** A viewer can only look. An operator can send commands. An admin manages users.
- [ ] **Device keys.** The API refuses a device without a valid key.
- [ ] **Names in the record.** Every command, acknowledgement and note stores who made it.
- [ ] **Arming.** A command marked as dangerous needs a second, separate action.
- [ ] **Abort.** The button is visible on every page. The device runs the abort itself, so it works without the network.
- [ ] **Sequences.** They run on the device. Praxis shows the countdown and the current step, and can start, hold and abort them.
- [ ] **Limits.** An operator sets warning and critical limits for a channel in the web client.
- [ ] **Failure rehearsal.** Run a full simulated test and cause each of these during it:
  - The network fails.
  - The API restarts.
  - The database stops.
  - The device program restarts.
  - A sensor stops sending.

Praxis is never the only safety system. A hardware stop must work when every computer is off.

## 1.0.0 Release

- [ ] **Compare runs.** Two runs are shown on one chart, aligned at T0.
- [ ] **Documentation.** It covers installation, connecting a device, running a test and reviewing it. It does not mention deleted code.
- [ ] **Automatic tests.** Every push runs the tests of the API, the device library, the simulator and the web client.
- [ ] **One real test.** A team records a real test with Praxis, and you fix what they report.
- [ ] **New repository.** Copy the finished code into it as one commit, without demo code or secrets. Keep the migrations. Archive this repository as private.

## After 1.0.0

Build these only when a user asks for them.

- A language for control sequences
- Drivers for commercial data acquisition hardware
- Dockable grid and table workspaces
- Shelving of alerts
- 3D views
- AI analysis
