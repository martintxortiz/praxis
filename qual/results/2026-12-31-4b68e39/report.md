# Qualification report of 4b68e39

Status: the campaign ended here on the request of the user. The campaign of 4b68e39 is complete. On 270f3a8 only TC-00 and TC-08 to TC-11 ran. The section "What was not run" lists the rest.

## Summary

Praxis keeps acknowledged data through crashes, and it is fast at the mission load. It is not ready for a professional test stand. A database outage of 90 seconds started a loop from which it did not recover under load, and one device can stop the storage of all others.

| Verdict | Count | Requirements |
|---|---|---|
| Pass | 14 | DI-01, DI-03, PF-01 to PF-08, ST-04, ST-05, RB-03, SC-01 |
| Fail | 7 | DI-02, ST-02, ST-03, RB-01, RB-02, SC-02, SC-03 |
| Inconclusive | 1 | ST-01 |

These numbers hold for the fixed budget: two processors, 2.5 gigabytes for the database and 1 gigabyte for the API.

| Rating | Value |
|---|---|
| Highest sustained rate, mission profile | 414,479 to 457,070 samples per second, median 435,336 |
| Rated load, half of the median | 217,668 samples per second, 3.2 times the mission rate |
| Viewer latency at the mission rate, 99th percentile | 23 milliseconds, and the limit is 500 |
| Command latency at the mission rate, 99th percentile | 5 to 9 milliseconds, and the limit is 2,000 |
| Processor use at the mission rate | 11% of two processors |
| Viewers | 160 without a limit found |
| Channels | 50,000 without a limit found |
| Event and command records | 1,930 per second, then records are lost |
| Longest database outage under load | shorter than 90 seconds at twice the mission rate |

The rated load holds only while the database stays available. Anomaly QA-01 explains why.

The worst anomalies are these:

- QA-01. After a database outage or an overload that fills the queue, devices resend the same frames in a loop. Storage does not recover while they keep sending, and the device library puts the hardware in its safe state at each reconnect.
- QA-02. One device that sends samples of 10,000 different days stops the storage of every device until somebody restarts the API. A device that resends the samples may stop it again.
- QA-03. A second device can replace samples of a connected device. Praxis acknowledges them and reports nothing.
- QA-04. A device clock that steps back loses samples without a loss report.
- QA-05 and QA-06. Event and command records are lost in an alarm flood, and when the API stops during a database outage.

## Matrix of requirements

14 pass, 7 fail, 1 inconclusive.

| Requirement | Case | Measured | Limit | Verdict |
|---|---|---|---|---|
| DI-01 Praxis stores each acknowledged sample once, unaltered and with its exact time | TC-01 | 0 | at most 0 | pass |
| DI-01 Praxis stores each acknowledged sample once, unaltered and with its exact time | TC-04 | 0 | at most 0 | pass |
| DI-01 Praxis stores each acknowledged sample once, unaltered and with its exact time | TC-07 | 0 | at most 0 | pass |
| DI-01 Praxis stores each acknowledged sample once, unaltered and with its exact time | TC-12 | 0 | at most 0 | pass |
| DI-02 Praxis reports each sample that it discards or never stores | TC-01 | 0 | at most 0 | pass |
| DI-02 Praxis reports each sample that it discards or never stores | TC-04 | 0 (197056648 samples still waited in the devices when the rig stopped waiting) | at most 0 | inconclusive |
| DI-02 Praxis reports each sample that it discards or never stores | TC-07 | 0 | at most 0 | pass |
| DI-02 Praxis reports each sample that it discards or never stores | TC-07D | 0 | at most 0 | pass |
| DI-02 Praxis reports each sample that it discards or never stores | TC-08 | 55 | at most 0 | fail |
| DI-02 Praxis reports each sample that it discards or never stores | TC-10 | 0 | at most 0 | pass |
| DI-02 Praxis reports each sample that it discards or never stores | TC-07L | 0 | at most 0 | pass |
| DI-03 Acknowledged samples survive a killed API or database | TC-07 | 0 | at most 0 | pass |
| PF-01 A new value reaches a viewer within 500 milliseconds at the mission profile | TC-03 | 23, 22.7, 22.5, 22.9, 23 | at most 500 | pass |
| PF-02 The sustained rate of the scaled mission profile is at least twice the mission rate | TC-02 | 435336, 414479, 457070 | at least 135120 | pass |
| PF-03 At the mission profile the API and the database use at most 75% of their processor and memory caps | TC-03 | 13.9, 14.1, 14.3, 14.3, 14.5 | at most 75 | pass |
| PF-04 A command gets its answer within 2 seconds, at the mission profile and during overload | TC-03 | 5.9, 5.6, 5.3, 8.7, 5.3 | at most 2000 | pass |
| PF-04 A command gets its answer within 2 seconds, at the mission profile and during overload | TC-04 | 8.4 | at most 2000 | pass |
| PF-05 A chart of all stored data of one channel loads within 2 seconds | TC-06 | 384.8 | at most 2000 | pass |
| PF-06 10,000 raw samples of one channel load within 10 seconds | TC-06 | 22.6 | at most 10000 | pass |
| PF-07 Ten viewers can watch at the mission profile within the PF-01 limit | TC-05 | 160 | at least 10 | pass |
| PF-08 With 10,000 channels the channel tree loads within 2 seconds | TC-05 | 54.4 | at most 2000 | pass |
| ST-01 A steady run causes no restart and no memory trend that uses a quarter of a cap within 30 days | TC-12 | 522 (a memory trend after 3600 seconds. The rules ask for 8 hours before this is a fail.) | at most 25 | inconclusive |
| ST-02 After a fault ends, latency returns inside the PF-01 limit within 60 seconds | TC-07 | 26.7 | at most 60 | pass |
| ST-02 After a fault ends, latency returns inside the PF-01 limit within 60 seconds | TC-07D | 0 | at most 60 | pass |
| ST-02 After a fault ends, latency returns inside the PF-01 limit within 60 seconds | TC-07L | 590.2 | at most 60 | fail |
| ST-03 After overload ends, the system recovers within 60 seconds and nobody restarts it | TC-04 | never | at most 60 | fail |
| ST-04 Overload causes no out of memory kill and no restart | TC-04 | 0 | at most 0 | pass |
| ST-05 A database that stops storing, and a silent device, raise a critical event within 10 seconds | TC-07 | 6 | at most 10 | pass |
| ST-05 A database that stops storing, and a silent device, raise a critical event within 10 seconds | TC-07D | 1.3 | at most 10 | pass |
| ST-05 A database that stops storing, and a silent device, raise a critical event within 10 seconds | TC-07L | 5.8 | at most 10 | pass |
| RB-01 Bad input from one device never restarts the API and never alters the data of another device | TC-09 | 1.2002e+06 | at most 0 | fail |
| RB-02 Praxis rejects or marks a timestamp that cannot be right | TC-08 | 71 | at most 0 | fail |
| RB-03 A full database disk does not stop the API, and storage resumes without loss | TC-07D | 0 | at most 0 | pass |
| SC-01 Each private route and socket refuses missing or wrong credentials | TC-11 | 0 | at most 0 | pass |
| SC-02 Command and event records are complete and no application user can delete them | TC-10 | 68738 | at most 0 | fail |
| SC-03 The API limits password guesses for one name | TC-11 | 9 | at most 5 | fail |

"never" means that the event did not happen before the rig stopped waiting.

## State of the findings on 270f3a8

The commit 270f3a8 is newer than the tested one. TC-08 to TC-11 ran on it, and `../2026-12-31-270f3a8/results.json` has the values. QA-10 comes from reading the code.

| Finding | State on 270f3a8 | Evidence |
|---|---|---|
| QA-01 resend loop | not tested | TC-07L was stopped, and TC-04 did not start. |
| QA-02 many days stop the storage | still there in part | Praxis refuses one frame with 10,000 days and keeps storing. With 10,000 frames of one day each the storage still stops, and 600,000 samples of a healthy device waited after 60 seconds. |
| QA-03 a second device replaces samples | fixed | Praxis refused the 100 samples with a message, and the connected device lost none. |
| QA-04 a clock that steps back | still there | The same 5 and 50 of 240 samples were lost without a loss report. |
| QA-05 alarm flood | fixed at the tested rate | All 200,000 records were stored, at 9,951 records per second. |
| QA-06 commands during an outage | still there | 0 of 20 commands had a record after the kill of the API. |
| QA-07 an administrator deletes records | still there | 29 of 38 records were deleted. |
| QA-08 impossible times | fixed | Praxis still stores them, and now each case gives a warning. |
| QA-09 password guesses | fixed | Praxis checked 5 guesses in the worst 30 seconds. |
| QA-10 health check | still there | The check reads only the status 200 (`api/src/main.rs:252`). |
| QA-11 memory growth | not tested | TC-12 did not run. |
| QA-12 flaky API test | not seen | The API tests passed in both runs of TC-00. Two runs do not prove a fix. |

## Breaking points

| Load | First part that fails | How it fails | How it recovers |
|---|---|---|---|
| Samples, mission profile | At 6.4 to 7.1 times the mission rate, the single database writer. Its process uses about 90% of one processor. | The acknowledgement latency grows, then the queue. | By itself after a short burst. Not after a long one, see below. |
| Samples, 16 channels with 500 samples per frame | Same part, above 432,432 to 484,848 samples per second. | Same. | Same. |
| Samples, 2,000 channels with 1 sample per frame | Same part, above 269,070 samples per second. | Same. | Same. |
| Burst of 5 seconds at two times and 5 seconds at three times the sustained rate | Nothing. The queue reached 6.2 million samples. | | 32 seconds. The limit is 60. |
| Flood of 30 seconds at two times and 30 seconds at three times the sustained rate | The queue of 250 megabytes, which held about 7.9 million samples. | Devices reconnect and resend. Operators see no new values. | Not within 15 minutes. A system without repeated work needs 3 minutes. |
| Database outage | The same queue. At twice the mission rate it was full after about 55 seconds. | Same. | Not within 10 minutes while the load continued. |
| Event changes | The journal, at 1,930 records per second. 100,000 records can wait. | It drops new records and writes a line to the API log. | By itself, but the records are gone. |
| Viewers and channels | Not found. 160 viewers had a 99th percentile of 31 milliseconds. The tree of 50,000 channels loaded in 289 milliseconds. | | |
| Disk | Not tested to its limit on the host disk. One sample takes 108.7 bytes before compression. The mission rate therefore writes about 26 gigabytes per hour. No rule deletes old samples. | | |

## Stability and faults

The devices of these runs use the real device library. "Lost" counts acknowledged and measured samples that the database does not hold.

| Fault at the mission rate | Lost | Announced after | Viewer latency back after |
|---|---|---|---|
| Kill the API for 5 seconds | 0 | not required | 1.0 s |
| Kill the database for 15 seconds | 0 | 5.6 s | 0 s |
| Freeze the database for 30 seconds | 0 | 5.7 s | 0 s |
| Limit the database to a tenth of a processor for 60 seconds | 0 | not required | 0 s |
| Cut the network of the devices for 30 seconds | 0 | 6.0 s | 26.7 s |
| Silent devices for 20 seconds | 0 | 5.1 s | 1.1 s |
| Small device buffer, database away for 40 seconds | 0 | not required | 0 s |
| Small device buffer, API away for 40 seconds | 2,125,600, all reported | not required | 1.0 s |
| Full database disk for 30 seconds, at a fifth of the rate | 0 | 1.3 s | 0 s |
| Database away for 90 seconds, at twice the rate | 0 after the load ended | 5.8 s | not within 590 s |

The soak test ran for one hour at 30,665 samples per second with 236 reconnects. It stored 110,397,512 samples and lost none. No container restarted. Memory still grew in the second half hour. The database grew from 698 to 709 megabytes and the API from 39.2 to 41.1 megabytes. Both slopes would break the limit of ST-01 within 30 days. The database has 640 megabytes of shared buffers, so its growth may be a cache that still fills. The rules ask for 8 hours before this counts as a failure, so ST-01 is inconclusive. Run `--profile soak` to decide it.

## Risks that the review named

| Risk | Result |
|---|---|
| 1. A clock that steps back loses samples without a report | Confirmed. QA-04. |
| 2. The journal drops records | Confirmed. QA-05. |
| 3. An administrator can delete command records | Confirmed. QA-07. |
| 4. The health check answers with success while nothing is stored | Confirmed. The route returns status 200 with the text "degraded", and the check in `api/src/main.rs:254` reads only the status. QA-10. |
| 5. One task writes all telemetry and limits throughput | Confirmed. It limits Praxis at 6.4 times the mission rate, so PF-02 still passes. |
| 6. The API accepts any timestamp that is not negative | Confirmed in part. It stores all of them. Most get a clock warning. A single sample from 1970 and resent samples from the year 2200 get none. QA-08. |
| 7. Records in memory are lost when the API restarts during a database outage | Confirmed. QA-06. |

## Anomaly records

Each command runs from the root of the repository. The evidence is in `results.json` under the case, and in `logs/<case>.*.log`.

| Identifier | Requirement | Severity | Observed | Expected | Reproduce |
|---|---|---|---|---|---|
| QA-01 | ST-02, ST-03 | major | After the queue filled, each device reconnected about 37 times in 10 minutes and resent the same frames. The library ran the safe state callback each time. In the flood of TC-04, Praxis stored 83 million samples in about 31 minutes. 197 million still waited in the devices. The API stops reading a socket while the queue is full (`api/src/ingest.rs:231`), or closes it so that the device resends (`ingest.rs:236`). Frames that wait in the queue already are then stored a second time on the slower path (`recorder.rs:365`). | Recovery within 60 seconds. | `python3 qual/run.py --profile standard --ref 4b68e39 --cases TC-07L TC-04` |
| QA-02 | RB-01 | major | One frame with samples of 10,000 days, or 10,000 frames with one day each, needs more locks than the database has. The recorder repeats the batch forever, and 600,000 samples of a healthy device waited after 60 seconds. A frame with 1,000 days was stored in a smoke run. | Only the bad input fails. | `--cases TC-09` |
| QA-03 | RB-01 | critical | A second device resent 100 old samples with the channel name of a connected device. They took the place of its samples. Praxis acknowledged them. The owner check covers only live frames (`api/src/hub.rs:253`). | Praxis refuses them. | `--cases TC-09` |
| QA-04 | DI-02 | critical | A step back of 0.5 seconds lost 5 of 240 samples with no notice. A step of 5 seconds lost 50 with only a clock warning. The database keeps the first sample of a time (`recorder.rs:365`), and Praxis acknowledges the second. | Praxis reports each lost sample. | `--cases TC-08` |
| QA-05 | SC-02 | critical | 10,000 event changes per second for 20 seconds lost 68,689 of 200,000 records. No event tells the operator. 200 changes per second lost none. See `api/src/journal.rs:65`. | Complete records. | `--cases TC-10` |
| QA-06 | SC-02 | critical | 20 commands ran while the database was away. After a kill of the API, the database had none of them. Without the kill it had all 20. | Complete records. | `--cases TC-10` |
| QA-07 | SC-02 | major | The user "admin" deleted the data of a device, and 29 of 38 records went with it. Only an event text remains. See `api/src/storage.rs:344` and `storage.rs:350`. | No application user can delete them. | `--cases TC-10` |
| QA-08 | RB-02 | major | One sample from 1970 and 70 resent samples from the year 2200 were stored with no notice. | Praxis rejects or marks them. | `--cases TC-08` |
| QA-09 | SC-03 | major | Praxis checked 9 guesses for one name within 30 seconds, because its window is fixed (`api/src/auth.rs:54`). | At most 5. | `--cases TC-11` |
| QA-10 | none | minor | The container stays "healthy" while the database stores nothing. | A monitor can see the state from the health check. | `--cases TC-09` |
| QA-11 | ST-01 | minor | Memory grows over one hour, as the section on stability states. | No trend. | `--profile soak --cases TC-12` |
| QA-12 | none | minor | The API test `test_viewers_get_the_peaks_between_two_messages` failed in one of the runs of TC-00 on 4b68e39 and passed in the others. The cause is not known. The log is `../2026-12-31-4b68e39-smoke/logs/TC-00.api.log`. | A test gives the same result for the same commit. | `python3 qual/run.py --profile smoke --ref 4b68e39 --cases TC-00`, repeated |

## Suitability assessment

This assessment comes from reading 4b68e39. It is not a test result. "None found" means that a search of the repository found nothing.

### Command safety, SWE-134

| Item | Verdict | Evidence |
|---|---|---|
| a. Known safe state at start | partial | The library runs a safe state callback at a lost connection and at close (`device/src/praxis_device/device.py:55`), and not at the start. |
| b. Safe transitions between states | gap | None found. Praxis has no model of system states. |
| c. Safe termination | partial | `close()` runs the callback (`device.py:105`). The callback is optional (`device.py:294`). |
| d. An override needs two independent actions | gap | One click sends a command (`web-client/features/schematic/send-command.ts:7`). |
| e. Rejects commands out of sequence | partial | The device refuses late commands (`device.py:315`, `device.py:426`). Nothing checks the order of commands. |
| f. Detects changed memory | gap | None found. |
| g. Checks the integrity of inputs and outputs | partial | The API checks the type of a value (`api/src/commands.rs:57`, `commands.rs:106`). It has no limits for a value. |
| h. Checks prerequisites before a critical command | gap | The page refuses only when it shows the past or a stale state (`send-command.ts:9`). |
| i. No single event starts a hazard | gap | One click or one request is enough (`api/src/main.rs:130`). |
| j. Responds in time to a failure | partial | Critical events came within 6 seconds in TC-07. No automatic abort rule was found. |
| k. Handles errors | partial | TC-07 passes. QA-01 and QA-02 show errors that repeat forever. |
| l. Can place the system in a safe state | partial | The library does it when the connection ends. No single command for all devices was found. |

### Other items

| Item | Verdict | Evidence |
|---|---|---|
| Audit trail | gap | QA-05, QA-06 and QA-07. |
| Roles | gap | Each user can send commands (`api/src/main.rs:130`). Only the name "admin" has more rights (`api/src/auth.rs:39`, `auth.rs:315`). |
| Time | gap | Praxis compares the device clock with the clock of the API (`api/src/clock.rs:27`). It records no time source. No IRIG-B or Precision Time Protocol support was found. |
| Availability | gap | One server and no standby. A backup runs once a day on the same host and seven are kept (`db/backup.sh:28`, `docker-compose.yml:39`). A disk failure may lose the backups too. |
| Test runs | gap | None found. |
| Alarms | gap | Events have levels. The acknowledge button is disabled (`web-client/features/events/event-bar.tsx:155`). No shelving was found, and a flood loses records. |
| Operator display | partial | Stale values are marked after 5 seconds (`web-client/features/channels/live.ts:10`). Numbers may change every 20 milliseconds (`api/src/live.rs:39`), and the standard asks for once a second. |
| Offline use | meets | The test stack has no way to the internet. The fonts are part of the web client (`web-client/package.json:18`). |
| Configuration control | gap | The API refuses an edit that is based on an old copy (`api/src/nodes.rs:359`). It keeps no versions. |
| Hardware | gap | The repository has a device library and simulators. No driver for test equipment was found. |

## Test exceptions

- Test containers have caps and the deployed containers have none. The run without caps would cover this, and it did not run. The ratings therefore hold only for the fixed budget.
- The path has no Traefik proxy and no encryption.
- All parts share one host, so network delay is near zero.
- The load generator of TC-02 and TC-04 is not the device library. It copies the reconnects, the resends and the ping times of the library. It has no buffer limit, so it never drops frames. A real device holds 100 megabytes and then drops the oldest frames with a report.
- Other containers worked on the host during the campaign. The rig repeated TC-02 once, because neighbors were busy for 15.8% of the first attempt. `results.json` lists that attempt under `discarded`. TC-01, TC-08 and TC-11 ran with 5% to 13% of disturbed time. Their verdicts do not depend on speed.
- The local deployment of Praxis was replaced several times during the campaign. The cause was new commits and not the campaign.

## Changes to the program

`requirements.toml` is unchanged. These changes went into `PROGRAM.md`, `config.toml` and the rig before the standard campaign:

- The host is a test machine, so a restart of a neighbor is recorded and does not abort a run.
- TC-07D tests the full disk with a database in a memory file system, so the host disk stays safe.
- TC-04 has a burst and a flood. A flood of a minute cannot drain within the 60 seconds of ST-03 on any system.
- The rig waits for a quiet host and repeats a disturbed case. The load of the neighbors decides that, and the verdict does not.
- New sections in `config.toml` hold the shapes, the overload, the scaling steps, the faults and the settings of the deployed database.

These changes came after the first results were known. `results-first-run.json` has the results before them.

- ST-03 now fails when the flood never drains. The first run gave a pass, because the rig ignored frames that never got an acknowledgement. This change made the verdict stricter.
- DI-02 no longer counts samples that still wait in their device. The first run counted 209 million of them as lost, and that was wrong. TC-04 now gives DI-02 the value 0 and the verdict inconclusive, because the rig stopped before they arrived. DI-02 fails because of TC-08.
- TC-07L is new. It repeats the resend loop with the real library.
- The planted fault of the self test changed. Its device now forgets each frame that it measures while it is offline. The old plant lost nothing with the library of 270f3a8. The new plant passed on 270f3a8 and did not run on 4b68e39, whose campaign used the old one.
- TC-09 also sends many days in many frames. RB-01 failed before this change too.

RB-01 counts a replaced sample twice, once as missing and once as altered.

## What was not tested

- a power cut, a browser, real hardware, a real network and encryption
- a soak test longer than one hour
- the backup container and a restore from a backup
- the host disk at its limit
- a login attack that uses many names

## How to run again

```
python3 qual/run.py --profile standard --ref 4b68e39
python3 qual/run.py --profile standard --ref 4b68e39 --keep --cases TC-04
python3 qual/run.py --deployed --ref 4b68e39
python3 qual/run.py --versus 4b68e39 --ref 270f3a8
```

The first command takes about 4 hours on a quiet host. `PROGRAM.md` has the other commands.

## What was not run

The user ended the campaign before these runs. No run has a measured duration. The estimates come from the length of the same cases with caps.

| Run | Command | Estimate |
|---|---|---|
| Ratings of the server without caps, TC-02 to TC-05 | `python3 qual/run.py --deployed --ref <commit>` | 75 minutes |
| Noise of this host | `python3 qual/run.py --versus 4b68e39 --ref 4b68e39` | 80 minutes |
| Comparison of 4b68e39 with 270f3a8, after the noise run | `python3 qual/run.py --versus 4b68e39 --ref 270f3a8` | 80 minutes |
| Resend loop on 270f3a8 | `python3 qual/run.py --profile standard --ref 270f3a8 --keep --cases TC-07L TC-04` | 60 minutes |

Without the first run, the production server has no rating. Without the noise run, no small difference between two versions can be judged. A smoke run without caps set the deployed database settings and finished TC-03 and TC-05, but its numbers are not results. The memory guard was not tested with a full load on that database.
