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
