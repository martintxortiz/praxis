# Praxis qualification program

This program finds where Praxis breaks, whether it keeps data through faults, how fast it answers and what blocks its use at a professional aerospace test site. One command runs a campaign. A second command compares two versions.

## What the program is not

The program is not a certification. It copies practices from the European space software standard ECSS-E-ST-40C, from the NASA software requirements NPR 7150.2D and from the Aerospace Corporation guide "Test like you fly". It has no independent test organization, no customer requirements baseline and no qualified tools. A verdict holds for one commit, one reference configuration and one host.

## Files

| File | Content |
|---|---|
| `PROGRAM.md` | The rules, the test cases and the method. |
| `requirements.toml` | Each requirement, its limit and its source. |
| `config.toml` | The reference configuration, the mission profile and the run profiles. |
| `run.py` | Runs a campaign. |
| `compare.py` | Compares two sets of result files. |
| `rig/` | The load generator, the probes and the checkers. They run in a container without Docker access. |
| `stack.yml`, `stack-caps.yml`, `stack-deployed.yml`, `stack-disk.yml` | What the test stack changes in `docker-compose.yml`: the images and network, the caps, the settings of the deployed database, and the small disk of TC-07D. |
| `results/` | One folder per campaign. |

## How to run

Run each command from the root of the repository. The host needs Docker, git and Python 3.13. The program installs nothing on it.

| Purpose | Command |
|---|---|
| Check that the rig works, about 40 minutes | `python3 qual/run.py --profile smoke` |
| Run a campaign, about 4 hours | `python3 qual/run.py --profile standard` |
| Run a campaign with an 8 hour soak test | `python3 qual/run.py --profile soak` |
| Rate the server without caps, about 2 hours | `python3 qual/run.py --deployed` |
| Test another commit | `python3 qual/run.py --profile standard --ref 4b68e39` |
| Run some cases again and keep the other results of the same folder | `python3 qual/run.py --profile standard --cases TC-08 TC-11 --keep` |
| Measure the noise of this host | `python3 qual/run.py --versus 4b68e39 --ref 4b68e39` |
| Compare a new commit with an old one | `python3 qual/run.py --versus 4b68e39 --ref HEAD` |
| Compare result files again | `python3 qual/compare.py --old old-*/results.json --new new-*/results.json --noise noise.json` |
| Check the types and run the offline tests of the rig | `python3 qual/run.py --check` |
| Prove that the guard removes the stack | `python3 qual/run.py --prove-guard` |
| Remove what an interrupted run left, and the images of the rig | `python3 qual/run.py --clean` |

`run.py` tests a commit and not the working tree, so commit a change before you test it. The rig itself comes from the working tree. The results go to `qual/results/<date>-<commit>/`. `results.json` has each value, `matrix.md` has the verdicts, and `logs/` has the output of the rig, the API, the database and the proxy.

## Rules

The research before the first campaign produced these rules. The rig and the people who run it follow them.

### Before a test runs

| Rule | Source |
|---|---|
| Write each requirement and its limit before the first run. Do not change a limit after you see a result. | ECSS-E-ST-40C 5.3.5.4 approves the validation specification before testing. |
| Freeze what you test. Record the commit, the image digests, the database settings and the host. | ECSS-E-ST-40C test readiness review. |
| Prove that each check can fail before you trust a pass. | DO-330 treats a tool that can miss an error as a tool that needs qualification. |
| The agent that runs the tests did not write the code under test. | ECSS-E-ST-40C 5.6.2.1 asks for a stated level of independence. |
| Run the existing automated tests first. Stop if they fail. | ECSS-E-ST-40C test readiness review. |

### What to test

| Rule | Source |
|---|---|
| Test the deployed images in the deployed order: web proxy, API, database. | Test like you fly. |
| Write down each difference from the real deployment as a test exception. | Test like you fly. |
| Run whole scenarios, not only pieces. | Boeing split a Starliner software test into chunks and missed a timer error. |
| Use the real device library in fault tests. | Test like you fly. |
| Load old data before you time history queries. | The sample table compresses data after one day. |
| Use stress, boundary and unusual inputs at the limits of each requirement. | ECSS-E-ST-40C 5.5.3.2 and 5.6.3.1. |
| Run long enough for values to accumulate. | A Patriot battery ran over 100 hours and its clock error grew. A Boeing 787 generator counter overflowed after 248 days. |

### How to measure

| Rule | Source |
|---|---|
| Send on a fixed schedule. Time each frame from the moment it was due. | Gil Tene, coordinated omission. |
| A slow server must not slow the sender, because a device samples on its own clock. | Schroeder and others, NSDI 2006, on open and closed load. |
| Report the median, the 99th and 99.9th percentiles and the maximum. Never report a mean alone. | Raasveldt and others, DBTest 2018. |
| Exclude warm-up. State whether caches were cold or warm. | Raasveldt and others. |
| Repeat each measurement and report the spread. | Maricq and others, OSDI 2018. |
| Compare two versions by alternating them in one session. Do not compare with a number from another day. | Small setup details change results, as Mytkowicz and others showed in 2009. Cloud machines vary, as Laaber and others measured in 2019. |
| Check that the load generator is not the limit. | A busy generator adds its own delay to the result. |
| Check that the stored data is correct, not only fast. | Raasveldt and others. |
| Count errors apart from latencies. | A fast error would lower the latency figure. |
| Compare with a vendor number only when workload, hardware and durability settings match. | Synnax published a bulk write test on a 12 core laptop and states no durability settings. |

### Faults and breaking points

| Rule | Source |
|---|---|
| State the normal behavior, inject one fault, then check that normal behavior returns. | Principles of chaos engineering. |
| Keep the damage of a fault inside the test stack. | Principles of chaos engineering. |
| After overload, remove the load and check that the system recovers by itself. | Huang and others, OSDI 2022, studied outages that continued after the trigger ended. |
| Test a slow part as well as a dead part. | Gunawi and others, FAST 2018. |
| Test the error handling paths. | Yuan and others, OSDI 2014, traced 92% of catastrophic failures to wrong handling of reported errors. |
| Verify that the system announces its own failures. | In the 2003 Northeast blackout an alarm system stopped and the operators did not know. |
| Send one bad input and check that only that input fails. | In 2023 one flight plan stopped the main and backup systems of the British air traffic service. |
| Check that acknowledged data survives a process crash. A killed process is not a power cut. | Rebello and others, ATC 2020, on data loss after failed disk writes. |
| Find the breaking point, then rate the system below it. | ECSS-E-ST-40C 2009, 5.3.8.1, names 25% load and memory margins at qualification review. |

The principles of chaos engineering advise experiments on the live system. This program does not follow that advice, because Praxis runs on one server with no standby.

### Verdicts and anomalies

| Rule | Source |
|---|---|
| A requirement gets one verdict: pass, fail or inconclusive. | Program decision. |
| Record each anomaly with the command that reproduces it. Do not run a test again until it passes. | ECSS-E-ST-10-03 handles test anomalies formally. |
| Do not fix the application during a campaign. Fix it afterwards and run the campaign again. | Configuration control. |

### Safety of the campaign

The campaign runs on a test machine beside other containers, one of which is the local deployment of Praxis. The rig enforces these rules.

| Rule |
|---|
| The rig creates and removes only containers, networks, volumes, builders and images whose name starts with `praxis-qual`. It never prunes and publishes no port. |
| The rig never connects to another container. Its network has no way out. |
| The rig uses the images that the local deployment already built, or builds with a builder that has a CPU set and a memory cap. |
| Each test container has a CPU set and a memory cap. The kernel kills test processes first when memory runs out. |
| The rig aborts when free memory or free disk falls below the limit in `config.toml`. |
| The rig records each other container that starts, stops, restarts or changes its health, because that can disturb a measurement. |
| The rig waits until other work on the host is quiet before a case with timed limits. It never stops that work. |
| The rig never fills the host disk. The disk full test keeps the database in a memory file system. |
| The rig removes its containers and volumes when it ends, also after an error. |

## Reference configuration

A rating holds for this budget on this host. `config.toml` has the numbers.

| Part | Processors | Memory cap |
|---|---|---|
| Database | 0 and 2, one physical core | 2.5 gigabytes |
| API | 0 and 2 | 1 gigabyte |
| Web proxy | 0 and 2 | 256 megabytes |
| Load generator | 1 and 3, the other physical core | 1 gigabyte |

The rig tunes the database for this budget with `timescaledb-tune`. The report records the settings.

These are the known test exceptions:

- Test containers have caps. The deployed Compose file sets none, so its database tunes itself to the whole host and gets a larger buffer cache than the test database. The production server will be another instance with the same hardware and the same services as this host. A run with `--deployed` covers this exception, as the section "Run without caps" states.
- The test path has no Traefik proxy and no encryption.
- Devices, viewers and servers share one host, so network delay is near zero.

### Run without caps

`run.py --deployed` runs TC-02, TC-03, TC-04 and TC-05 with no processor set and no memory cap on the database, the API and the web proxy. The database gets the settings of the local deployment from the `[deployed]` section of `config.toml`. Resource use is measured against the whole host. The load generator stays on processors 1 and 3, so it takes time from the server. The numbers are therefore low estimates for the production server. The fixed budget stays the baseline for a comparison of versions.

## Mission profile

The mission profile is an engine test stand. Its low speed device samples each channel at 250 hertz, the rate of the NASA Stennis low speed data system. NASA states a possible total of 200,000 samples per second for that system.

| Device | Channels | Rate | One frame holds |
|---|---|---|---|
| Low speed acquisition | 200 numbers | 250 hertz | 25 samples each 100 milliseconds |
| Fast pressure | 16 numbers | 1,000 hertz | 20 samples each 20 milliseconds |
| Housekeeping | 100 numbers | 10 hertz | 1 sample |
| Valve controller | 20 states, 8 events, 4 commands | 20 hertz | 1 sample |

The total is 67,560 samples per second. Five viewers watch 60 channels each. Latency and resource limits apply at this fixed load, so two versions get the same work.

## Test cases

| Case | What it does | Requirements |
|---|---|---|
| TC-00 entry checks | Runs the existing tests, the rig self test and the host guard. | none |
| TC-01 integrity | Sends the mission profile with data that describes itself, then proves each sample with SQL. | DI-01, DI-02 |
| TC-02 throughput | Raises each sampling rate of the mission profile by one factor until the rate is not sustained. Also searches the limit for deep frames and for wide frames. | PF-02 |
| TC-03 mission load | Runs the mission profile with viewers and commands and measures latency and resources. | PF-01, PF-03, PF-04 |
| TC-04 overload | Sends two and three times the sustained rate, then half of it. | DI-01, DI-02, PF-04, ST-03, ST-04 |
| TC-05 scaling | Adds viewers, then channels, until a limit fails. | PF-07, PF-08 |
| TC-06 history | Loads an aged database and times chart queries and raw queries. | PF-05, PF-06 |
| TC-07, TC-07D and TC-07L fault matrix | Kills, freezes, slows, disconnects or fills one part at a time during load. | DI-01, DI-02, DI-03, RB-03, ST-02, ST-05 |
| TC-08 clock faults | Steps a device clock back, sends impossible times and offsets the clock. | DI-02, RB-02 |
| TC-09 robustness | Sends seeded random input and boundary input next to a healthy device. | RB-01 |
| TC-10 alarm flood | Switches events fast, sends commands during a database outage and counts the records. | DI-02, SC-02 |
| TC-11 access control | Calls each route and socket with no credentials and with wrong credentials. | SC-01, SC-03 |
| TC-12 soak | Runs a steady load with reconnects, viewer changes, events and commands. | DI-01, ST-01 |

The faults in TC-07 are these:

- kill the API process and start it again
- kill the database process and start it again
- freeze the database for 30 seconds
- limit the database to a tenth of one processor for 60 seconds
- cut the network of a device for 30 seconds
- fill the database disk, then free it. This is TC-07D, because its database runs in a memory file system.
- stop a device from sending while its connection stays open
- keep the database away, and then the API, until the device buffer overflows, with a buffer that the test shrinks. While only the database is away, the API still holds the frames that the device drops.
- keep the database away for 90 seconds at twice the mission rate, so that the queue of the API fills. This is TC-07L. The real library must then deliver the backlog.

## Method

### Data that describes itself

Each channel sends its sample number as the value. The sample time is the start time plus the number times the period. One SQL query then proves that each sample arrived once, unaltered and with its time to the microsecond. The rig needs no log of what it sent.

### Latency

The time of the newest sample in a frame is the time the frame was due. A viewer subtracts that time from its own clock. A late sender therefore counts as latency, as an operator would see it.

For PF-04 the rig measures the time between the scheduled command and the device answer. A device can answer with success or failure. The rig counts a refusal, an unknown outcome, a malformed reply or a connection failure as an infinite wait in the 99th percentile.

### Sustained rate

A rate is sustained when all of these hold for the whole measured window:

- no device is disconnected or refused
- the 99th percentile of acknowledgement latency stays under 2 seconds and does not grow
- the queue that `/api/v1/health` reports holds less than 2 seconds of data
- the generator sends 99% of the frames within 50 milliseconds of their schedule

The last condition tests the generator. The verdict is inconclusive when it fails.

The rated load is half the highest sustained rate. This copies the 50% load margin that ECSS names for the preliminary design review.

### Resource use

Processor use is the processor time of the database, the API and the web proxy together, divided by the time of their two processors. Memory use of a container is the peak of the memory that the kernel cannot reclaim, which is the `anon` and `shmem` counters of its control group. File cache does not count.

### Repetitions

A repeated measurement passes when each repetition meets the limit. It fails when none does. It is inconclusive when the repetitions disagree.

`requirements.toml` lists each case that must measure a requirement. A missing measurement makes a pass inconclusive. A failed measurement still counts as a failure. With `--keep`, a rerun replaces the result of that case even if the rerun stops with an error.

### Other work on the host

The rig reads the processor time of each other container and of the login sessions once a second. It repeats a case with timed limits when that work was busy for more than 5% of the time. The processor time of the neighbors decides this, and the verdict does not. `results.json` lists each discarded attempt with its values under `discarded`. After three disturbed attempts a failed timed limit is inconclusive, and a pass stays a pass.

### Overload

TC-04 has two parts. The burst is short, so that a perfect system can store its backlog within the 60 seconds of ST-03. Recovery ends when the latency of the steady devices is back under 2 seconds in storage and under the PF-01 limit at a viewer. The flood is long enough to fill the queue of the API. It tests ST-04 and the integrity, and the report states how long the backlog takes. A perfect system delivers this backlog in 3 minutes. ST-03 fails when the devices still hold a part of it after the 15 minutes of `drain_minutes`, because a backlog that never drains is no recovery.

### Viewer latency

Praxis sends only the newest value of a channel. A frame that a viewer never saw gets the latency of the next one that it did see. A viewer that freezes for 3 seconds therefore counts each frame of these 3 seconds as late.

### Soak test

The soak test stores every sample. The rig picks the highest rate, up to the mission profile, that keeps the stored data inside the disk budget in `config.toml`. The report states the rate it used.

The rig drops the first half of the run and tests the rest for a memory trend with the Mann-Kendall test and Sen's slope. A run without a trend passes. A run with a trend that would break the limit is inconclusive if it is shorter than 8 hours and fails if it is 8 hours or longer. A restart or a killed process fails at any length.

### Impossible times

A sample time is impossible when it lies more than 60 seconds after the server clock or before the year 2000. An old time alone is not impossible, because a device sends old samples after an outage.

### Comparing two versions

1. Calibrate once per host: run one commit against itself. The difference is the noise of this host.
2. Build both versions.
3. Alternate the two versions in random order, five times each.
4. Call a metric better or worse only when the two sets of values do not overlap and the medians differ by at least 5%, or by the noise from step 1 when that is larger.
5. Call a metric the same when the medians differ by less than that.
6. Call it inconclusive in every other case.

### When to run

The owner of Praxis starts each run and names its commit. A new commit never starts a run, and a campaign never moves to a newer commit.

After a fix, run only the case that covers it, for example `python3 qual/run.py --profile standard --ref <commit> --cases TC-08`. Run the full campaign on a version that is about to go to the production server.

### Rig self test

Each kind of check first runs against a fault that the rig plants:

- delete one stored sample and alter another, then expect the integrity check to fail
- add 200 milliseconds of delay, then expect the measured latency to rise by 200 milliseconds
- use a device that drops its unsent frames, then expect the fault check to report a loss
- point the access check at a public route, then expect it to report the route as open
- give the comparison two sets of results that differ by 20%, then expect it to report worse

## Readiness and review

A campaign starts when the commit is named, TC-00 passes and the host guard passes. It ends when each requirement has a verdict and each failure has an anomaly record. You then decide which result becomes the baseline.

## Anomaly record

Each record has an identifier, the requirement, the observed behavior, the expected behavior, the command that reproduces it, the evidence files and one severity:

- critical: data is lost or altered without a report, or a wrong command can reach hardware
- major: a requirement fails
- minor: no requirement fails

## Suitability assessment

These items need inspection of the code and design. The report gives each item the verdict meets, partial or gap, with the file and line that show it.

| Item | Criterion |
|---|---|
| Command safety | Each of the twelve items of NASA requirement SWE-134 in NPR 7150.2D section 3.7.3. |
| Audit trail | No application user can change or delete command and event records. NIST SP 800-53 AU-9. |
| Roles | A user can view without the right to command. |
| Time | Devices synchronize with IRIG-B time codes or the Precision Time Protocol, each accurate to about 1 microsecond. Praxis records the time source. |
| Availability | A failed server has a standby. The project states how much data a disk failure loses. |
| Test runs | An operator can name, mark, freeze and export one test run. |
| Alarms | Alarms have priorities, acknowledgement, shelving and flood handling, as in ISA-18.2. |
| Operator display | Stale values are marked. A number that an operator reads updates at most once a second, as FAA HF-STD-001 8.5.1.3 states. |
| Offline use | The system runs with no internet connection. |
| Configuration control | Workspaces and channel definitions have versions. |
| Hardware | Drivers exist for common test equipment. Synnax lists National Instruments, LabJack, OPC UA and Modbus. |

## Risks to probe first

A code review before the first campaign found these candidates. A test must confirm or reject each one.

1. A device clock that steps back may lose samples without a report, because the database keeps only the first sample of a channel at one time. See `api/src/recorder.rs`.
2. The journal for events and command records drops new records while 100,000 wait. See `api/src/journal.rs`.
3. An administrator can delete command records. See `api/src/storage.rs`.
4. The health check answers with success while the database stores nothing. See `api/src/main.rs`.
5. One task writes all telemetry and may limit throughput. See `api/src/recorder.rs`.
6. The API accepts any timestamp that is not negative. See `api/src/protocol.rs`.
7. Events and command records that wait in memory are lost when the API restarts during a database outage. See `api/src/journal.rs`.

## Limits of this program

- No test cuts the power.
- No test measures how fast a browser draws.
- No test uses real hardware or a real network between devices and servers.
- One cloud virtual machine shares its processors with other work. The rig measures that noise but cannot remove it.

## Sources

Read in part or in full during the research:

- [ECSS-E-ST-40C Rev.1, 2025](https://ecss.nl/wp-content/uploads/2025/05/ECSS-E-ST-40C-Rev.1(30April2025).pdf)
- [ECSS-E-ST-40C, 2009, margin reference values](https://ecss.nl/wp-content/uploads/standards/ecss-e/ECSS-E-ST-40C6March2009.pdf)
- [NASA NPR 7150.2D chapter 3, SWE-134](https://nodis3.gsfc.nasa.gov/displayDir.cfm?Internal_ID=N_PR_7150_002D_&page_name=Chapter3)
- [FAA HF-STD-001 chapter 8, response times](https://hf.tc.faa.gov/hfds/download-hfds/hfds_pdfs/Ch8_Computer_human_interface.pdf)
- [Raasveldt and others, fair database benchmarking](https://pdet.github.io/assets/papers/benchmarking.pdf)
- [Huang and others, metastable failures](https://www.usenix.org/publications/loginonline/metastable-failures-wild)
- [Principles of chaos engineering](https://principlesofchaos.org/)
- [Synnax comparison test](https://docs.synnaxlabs.com/blog/one-billion-rows)

Known from search summaries only. Read the original before you quote one outside this project:

- [Coordinated omission](https://groups.google.com/g/mechanical-sympathy/c/icNZJejUHfE)
- [Schroeder and others, open and closed load](https://www.usenix.org/conference/nsdi-06/open-versus-closed-cautionary-tale)
- [Maricq and others, performance variability](https://www.usenix.org/conference/osdi18/presentation/maricq)
- [Laaber and others, benchmarks in the cloud](https://research.chalmers.se/publication/511491/file/511491_Fulltext.pdf)
- [Bulej and others, duet benchmarking](https://arxiv.org/abs/2001.05811)
- [Gunawi and others, slow hardware](https://www.usenix.org/conference/fast18/presentation/gunawi)
- [Yuan and others, error handling failures](https://www.eecg.utoronto.ca/~stumm/Papers/Yuan-OSDI-14.pdf)
- [Rebello and others, failed disk writes](https://www.usenix.org/conference/atc20/presentation/rebello)
- [Machida and others, software aging trends](https://aip.ifi.uni-heidelberg.de/fileadmin/papers/2013/WoSAR_2013_-_Mann-Kendall_Test_-_Machida_et_al.pdf)
- [2003 Northeast blackout report](https://www.energy.gov/sites/prod/files/oeprod/DocumentsandMedia/BlackoutFinal-Web.pdf)
- [British air traffic failure of 2023](https://www.nats.aero/news/nats-report-into-air-traffic-control-incident-details-root-cause-and-solution-implemented/)
- [Patriot failure at Dhahran](https://www.globalsecurity.org/space/library/report/gao/im92026.htm)
- [Boeing 787 generator counter](https://www.federalregister.gov/documents/2015/05/01/2015-10066/airworthiness-directives-the-boeing-company-airplanes)
- [Starliner test gap](https://aerospaceamerica.aiaa.org/boeing-starliner-error-would-have-been-caught-with-expanded-testing/)
- [Test like you fly guide](https://aerospace.org/sites/default/files/2024-06/TOR-2014-02537-REV%20A%20-%20The%20Test%20Like%20You%20Fly%20Process%20Guide%20for%20Space%2C%20Launch%2C%20and%20Ground%20Systems.pdf)
- [DO-330 test tool qualification, vendor summary](https://ldra.com/wp-content/uploads/ldra/DO-330-Test-Tool-Qualification-Technical-Briefing-v2.0.pdf)
- [NIST AU-9, secondary summary](https://www.upguard.com/compliance/nist-sp-800-53/au/au-9)
- [Alarm numbers of ISA-18.2 and EEMUA 191, secondary summary](https://www.chemengonline.com/alarm-management-numbers/)
- [ECSS-E-ST-10-03C Rev.1, testing](https://ecss.nl/wp-content/uploads/2022/05/ECSS-E-ST-10-03-Rev.1(31May2022).pdf)
- [NASA Stennis data systems](https://ntrs.nasa.gov/api/citations/20040086461/downloads/20040086461.pdf)
