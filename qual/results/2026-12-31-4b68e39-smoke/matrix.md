## Matrix of requirements

4 pass, 5 fail, 13 inconclusive.

| Requirement | Case | Measured | Limit | Verdict |
|---|---|---|---|---|
| DI-01 Praxis stores each acknowledged sample once, unaltered and with its exact time | TC-01 | 0 | at most 0 | pass |
| DI-02 Praxis reports each sample that it discards or never stores | TC-01 | 0 | at most 0 | pass |
| DI-02 Praxis reports each sample that it discards or never stores | TC-08 | 55 | at most 0 | fail |
| DI-02 Praxis reports each sample that it discards or never stores | TC-10 | 0 | at most 0 | pass |
| DI-03 Acknowledged samples survive a killed API or database | not run |  | at most 0 | inconclusive |
| PF-01 A new value reaches a viewer within 500 milliseconds at the mission profile | TC-03 | 23 (the generator was late or a command failed) | at most 500 | inconclusive |
| PF-02 The sustained rate of the scaled mission profile is at least twice the mission rate | not run |  | at least 135120 | inconclusive |
| PF-03 At the mission profile the API and the database use at most 75% of their processor and memory caps | TC-03 | 11.1 | at most 75 | pass |
| PF-04 A command gets its answer within 2 seconds, at the mission profile and during overload | TC-03 | 5 | at most 2000 | pass |
| PF-05 A chart of all stored data of one channel loads within 2 seconds | TC-06 | 27 | at most 2000 | pass |
| PF-06 10,000 raw samples of one channel load within 10 seconds | TC-06 | 20.7 | at most 10000 | pass |
| PF-07 Ten viewers can watch at the mission profile within the PF-01 limit | not run |  | at least 10 | inconclusive |
| PF-08 With 10,000 channels the channel tree loads within 2 seconds | not run |  | at most 2000 | inconclusive |
| ST-01 A steady run causes no restart and no memory trend that uses a quarter of a cap within 30 days | not run |  | at most 25 | inconclusive |
| ST-02 After a fault ends, latency returns inside the PF-01 limit within 60 seconds | not run |  | at most 60 | inconclusive |
| ST-03 After overload ends, the system recovers within 60 seconds and nobody restarts it | not run |  | at most 60 | inconclusive |
| ST-04 Overload causes no out of memory kill and no restart | not run |  | at most 0 | inconclusive |
| ST-05 A database that stops storing, and a silent device, raise a critical event within 10 seconds | not run |  | at most 10 | inconclusive |
| RB-01 Bad input from one device never restarts the API and never alters the data of another device | TC-09 | 680200 | at most 0 | fail |
| RB-02 Praxis rejects or marks a timestamp that cannot be right | TC-08 | 71 | at most 0 | fail |
| RB-03 A full database disk does not stop the API, and storage resumes without loss | not run |  | at most 0 | inconclusive |
| SC-01 Each private route and socket refuses missing or wrong credentials | TC-11 | 0 | at most 0 | pass |
| SC-02 Command and event records are complete and no application user can delete them | TC-10 | 69150 | at most 0 | fail |
| SC-03 The API limits password guesses for one name | TC-11 | 9 | at most 5 | fail |
