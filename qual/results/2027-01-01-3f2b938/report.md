# Qualification report of 3f2b938

Status: the standard campaign is complete. 21 of 22 requirements pass, none fails, and ST-01 is open.

## What was tested

3f2b938 is a frozen copy of the working folder on 2027-01-01 at 14:52 UTC. It holds the reliability fix pass on top of f233de1. The commit is on no branch, and Git may delete it after two weeks. Compare these tree identifiers with `git rev-parse <commit>:<folder>` to check that a later commit has the same content.

| Folder | Tree |
|---|---|
| api | 251e21b95316 |
| device | 615fc8d801f6 |
| db | f6604d4b7f1e |
| web-client | 981a93c82e03 |
| qual/rig | e04d10795cdf |

The limits in `requirements.toml` are the limits of the campaign on 4b68e39. After that campaign, three requirements got more test cases, which makes them harder to pass. The reference configuration is the same: two processors, 2.5 gigabytes for the database and 1 gigabyte for the API. The cases ran in four parts on one version, and no case had to be repeated. `matrix.md` has each verdict and `results.json` has the data.

## Summary

The seven requirements that failed on 4b68e39 now pass.

| Requirement | Measured on 4b68e39 | Measured on 3f2b938 | Limit |
|---|---|---|---|
| DI-02 samples lost without a report | 55 | 0 | 0 |
| ST-02 recovery after a database outage of 90 seconds | over 590 s | 0 s | 60 s |
| ST-03 recovery after overload | never | 22 s | 60 s |
| RB-01 damage by one bad device | 1,200,200 | 0 | 0 |
| RB-02 impossible times without a notice | 71 | 0 | 0 |
| SC-02 lost or deleted records | 68,738 | 0 | 0 |
| SC-03 password guesses in 30 seconds | 9 | 5 | 5 |

## Ratings

| Rating | 4b68e39 | 3f2b938 |
|---|---|---|
| Sustained rate, mission profile, three searches | 414,479 to 457,070, median 435,336 samples per second | 399,311 to 439,789, median 399,311 samples per second |
| Sustained rate, large frames, median | 484,848 samples per second | 457,143 samples per second |
| Sustained rate, small frames, median | 269,070 samples per second | 257,666 samples per second |
| Rated load, half of the median | 217,668 samples per second | 199,655 samples per second, 3 times the mission rate |
| Viewer latency, 99th percentile | 23 ms | 23 ms |
| Command latency, 99th percentile | 5 to 9 ms | 9 to 12 ms |
| Event and command records | 1,930 per second, then losses | 9,948 per second without loss |
| Flood of 60 seconds, time to store the backlog | not within 15 minutes | 177 s |
| Database outage of 90 seconds at twice the mission rate | no recovery under load | backlog stored in about 40 s, no reconnect |

The three sustained rates are 4% to 8% lower. The values of the mission profile overlap, and the noise of this host was not measured, so the difference is inconclusive. TC-04 used the lower rate of its own search, so its flood was 12% smaller than on 4b68e39.

An outage longer than 90 seconds was not tested. The queue now continues in temporary files, and no limit for their size exists.

## Open requirement and anomalies

| Identifier | Requirement | Severity | Observed | Proposal |
|---|---|---|---|---|
| QA-11 | ST-01 | open | Memory grew in the second half of the soak hour: the database from 699 to 703 megabytes, the API from 433 to 435. The rules ask for 8 hours before this is a fail. | `--profile soak --cases TC-12` after QA-13 is fixed. |
| QA-13 | ST-01 | minor | The API used 433 megabytes in the soak test, and 41 on 4b68e39. Each password check needs a block of 19 megabytes, and the memory allocator keeps many of these blocks. The soak test logs in every 30 seconds. | Set `MALLOC_MMAP_THRESHOLD_=1048576` in `api/Dockerfile`. |
| QA-14 | none | minor | A clock that steps back 5 seconds creates 50 separate warnings. They may hide other alerts. | One warning per device with a count. |

Evidence for QA-13 comes from a separate test on this host with 200 logins in a row:

| Variant | API memory after 200 logins |
|---|---|
| f233de1, before the fix pass | 210 megabytes |
| 3f2b938 | 153 megabytes |
| 3f2b938 with the setting | 1 megabyte |

The growth stopped after about 10 logins in this test, and near 430 megabytes in the soak test. The cause is therefore older than the fix pass, but the soak test of 4b68e39 did not show it. By reading the code, a wrong password costs the same memory as a right one.

QA-10 has no test case. In this campaign, the container check only tells whether the API answers. Monitoring must read the `status` field of `/api/v1/health`.

## What was not run

- the soak test of 8 hours
- the rating without caps, `python3 qual/run.py --deployed`, so the production server has no rating
- the noise of this host and the direct comparison of two versions
- a power cut, a browser, real hardware, a real network, encryption and a restore from a backup

The suitability assessment in the report of 4b68e39 still applies. Its gaps, for example roles, two actions for dangerous commands and a standby server, are missing functions and not test failures.
