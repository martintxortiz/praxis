## Matrix of requirements

4 pass, 0 fail, 6 inconclusive.

| Requirement | Case | Measured | Limit | Verdict |
|---|---|---|---|---|
| DI-01 Praxis stores each acknowledged sample once, unaltered and with its exact time | not run |  | at most 0 | inconclusive |
| DI-02 Praxis reports each sample that it discards or never stores | not run |  | at most 0 | inconclusive |
| PF-01 A new value reaches a viewer within 500 milliseconds at the mission profile | TC-03 | 24.4 | at most 500 | pass |
| PF-02 The sustained rate of the scaled mission profile is at least twice the mission rate | not run |  | at least 135120 | inconclusive |
| PF-03 At the mission profile the API and the database use at most 75% of their processor and memory caps | TC-03 | 7.6 | at most 75 | pass |
| PF-04 A command gets its answer within 2 seconds, at the mission profile and during overload | TC-03 | 10 | at most 2000 | pass |
| PF-07 Ten viewers can watch at the mission profile within the PF-01 limit | TC-05 | 160 | at least 10 | pass |
| PF-08 With 10,000 channels the channel tree loads within 2 seconds | TC-05 | 80.3 | at most 2000 | pass |
| ST-03 After overload ends, the system recovers within 60 seconds and nobody restarts it | not run |  | at most 60 | inconclusive |
| ST-04 Overload causes no out of memory kill and no restart | not run |  | at most 0 | inconclusive |
