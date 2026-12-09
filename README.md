# QueuePilot

QueuePilot helps a campus IT help desk decide when to open counters. It runs the same walk-ins through two staffing plans and reports wait times, how many people were served, and what each staffing plan would cost. Take a plan from the dashboard to a staff scheduling discussion, or repeat the comparison over modeled days from the terminal.

## Run locally

Requires Python 3.11 or newer. Run from this folder. The simulator uses the Python standard library.

```console
python -m queuepilot serve
```

Open [the QueuePilot dashboard](http://127.0.0.1:8141). Use the counter controls or a candidate preset to change either schedule. The setup shows whether both plans use the same scheduled hours before you run the comparison. The initial plans each use 16 staff-hours. After a run, use **Inspect a window** to see how many people arrived, were served, and met the wait target. Export the full result as JSON from the results pane.

### Two-minute demo

1. The opening run replays a semester rush with seed 42. The candidate serves 9 more tickets and cuts served-ticket P90 wait by 3.13 minutes. The share of all arrivals served within 15 minutes falls by 5.51 percentage points.
2. Expand **Replay settings**, set the seed to 32, and compare again. The same plan serves a larger share within the wait target on that modeled day. Explain why a schedule should be checked over many possible days before rollout.
3. Change the workload to **Campus outage** and see whether the same allocation still meets your goal. Try closing all candidate counters to see missing wait data distinguished from a wait of zero minutes.

## Replay a day or run an experiment

```console
python -m queuepilot compare --csv examples/tickets.csv
python -m queuepilot compare --scenario outage --seed 10 --baseline 2 2 2 2 --candidate 1 3 3 1
python -m queuepilot experiment --scenario semester --seed 42 --days 50
python -m unittest discover -s tests -v
```

The four counter counts cover 09:00–11:00, 11:00–13:00, 13:00–15:00, and 15:00–17:00. Set `--sla` to change the wait target in minutes and `--hourly-rate` to set the scheduled payroll rate in rupees per counter-hour.

The CSV format takes up to 2,000 rows for one day. Use local `HH:MM` arrivals from 09:00 up to but excluding 17:00, and positive service and patience durations in minutes. Start with the bundled synthetic example. A real input should omit ticket descriptions, names, IDs, and contact details.

```csv
arrival,service_minutes,patience_minutes
11:12,10,20
11:16,6,15
```

## How the model works

- A single first-come-first-served queue feeds the open counters. An event heap orders arrivals, service completions, staffing changes, and patience deadlines. If a patience deadline and the next service start tie, the ticket leaves.
- A busy counter finishes its ticket when its shift ends. At 17:00, in-progress service finishes and queued tickets are recorded as waiting at closing. Cost covers scheduled hours only. It excludes service time after shift end and staffing constraints such as breaks.
- P90 is the nearest-rank percentile among tickets that start service. The wait-target denominator includes every arrival, so missed and abandoned tickets count against the target.
- The generated workload uses synthetic half-hour arrival rates and bounded draws for service and patience. CSV replay uses supplied values for all three. For real data, service duration for a ticket that abandoned and the patience of a ticket that was served typically need to be estimated.

## Research extension

The experiment runs both plans on the same inputs for each day and bootstraps whole paired days to estimate a 95% interval for the mean change in the share served within the target. For the bundled semester profile over 50 days starting at seed 42, the modeled change is +12.87 percentage points with a 9.80 to 15.93 interval. The interval describes variation under the synthetic model.

A follow-up study could use held-out campus help desk days to test whether time-varying staffing improves wait targets at equal scheduled hours. Fit arrival and service distributions on earlier days, vary patience assumptions, and report both service outcomes and operating costs by day and time window. [Guidelines for Using Common Random Numbers](https://business.columbia.edu/sites/default/files-efs/pubfiles/4261/glasserman_yao_guidelines.pdf)

[Engineering walkthrough](ENGINEERING.md) covers a reproducible comparison, the expected evidence, and the model boundary.
