"""First-come-first-served simulation with staffing changes and patient abandonment."""
from collections import deque
from dataclasses import dataclass
import csv
import heapq
from math import ceil, isfinite
from random import Random
from statistics import mean


OPEN = 9 * 60
DAY = 8 * 60
BLOCK = 120
SLOT = 30
MAX_TICKETS = 2_000
PROFILES = {
    # Modeled arrivals per half hour. These profiles are synthetic.
    "semester": (2, 3, 4, 4, 7, 10, 11, 13, 13, 12, 10, 8, 5, 4, 3, 2),
    "quiet": (2, 2, 3, 3, 5, 5, 6, 5, 5, 5, 4, 4, 3, 3, 2, 1),
    "outage": (3, 4, 5, 6, 8, 10, 14, 17, 18, 16, 12, 9, 7, 5, 3, 2),
}
BASELINE = (2, 2, 2, 2)
CANDIDATE = (1, 3, 3, 1)


@dataclass(frozen=True)
class Ticket:
    arrival: float
    service: float
    patience: float


def generate(scenario, seed):
    if not isinstance(scenario, str) or scenario not in PROFILES:
        raise ValueError("Choose semester, quiet, or outage.")
    if type(seed) is not int or not 0 <= seed < 2**32:
        raise ValueError("Use a whole-number seed from 0 to 4294967295.")
    random = Random(seed)
    tickets = []
    for slot, expected in enumerate(PROFILES[scenario]):
        offset = random.expovariate(expected / SLOT)
        while offset < SLOT:
            short = random.random() < (.57 if scenario == "outage" else .76)
            service = random.triangular(3, 13, 6) if short else random.triangular(12, 31, 17)
            patience = random.triangular(8, 65, 23)
            tickets.append(Ticket(slot * SLOT + offset, service, patience))
            offset += random.expovariate(expected / SLOT)
    return tickets


def read_csv(handle):
    rows = csv.DictReader(handle)
    required = {"arrival", "service_minutes", "patience_minutes"}
    if not rows.fieldnames or not required <= set(rows.fieldnames):
        raise ValueError("CSV needs arrival, service_minutes, and patience_minutes columns.")
    tickets = []
    for index, row in enumerate(rows, 2):
        if len(tickets) == MAX_TICKETS:
            raise ValueError("Limit CSV files to 2,000 tickets per day.")
        try:
            clock = row["arrival"].strip()
            if len(clock) != 5 or clock[2] != ":" or not (clock[:2] + clock[3:]).isascii():
                raise ValueError
            if not (clock[:2] + clock[3:]).isdigit():
                raise ValueError
            hour, minute = int(clock[:2]), int(clock[3:])
            arrival = hour * 60 + minute - OPEN
            service, patience = float(row["service_minutes"]), float(row["patience_minutes"])
            if minute > 59 or not 0 <= arrival < DAY:
                raise ValueError
            if not isfinite(service) or not 0 < service <= DAY or not isfinite(patience) or not 0 < patience <= DAY:
                raise ValueError
        except (AttributeError, TypeError, ValueError) as exc:
            raise ValueError(f"Invalid time or duration on CSV line {index}.") from exc
        tickets.append(Ticket(arrival, service, patience))
    if not tickets:
        raise ValueError("Provide at least one ticket in the CSV.")
    return tickets


def validate_plan(plan):
    if (not isinstance(plan, (tuple, list)) or len(plan) != DAY // BLOCK
            or any(type(count) is not int or not 0 <= count <= 12 for count in plan)):
        raise ValueError("Enter four staffing levels from 0 to 12.")
    return tuple(plan)


def percentile(values, fraction):
    return sorted(values)[max(0, ceil(fraction * len(values)) - 1)] if values else None


def clock(minute):
    hour, minute = divmod(int(minute) + OPEN, 60)
    return f"{hour:02}:{minute:02}"


def summarize(outcomes, sla):
    waits = [wait for state, wait in outcomes if state == "served"]
    p90 = percentile(waits, .9)
    at_target = sum(wait <= sla for wait in waits)
    return {
        "arrivals": len(outcomes),
        "served": len(waits),
        "left": sum(state == "left" for state, _ in outcomes),
        "closed": sum(state == "closed" for state, _ in outcomes),
        "mean_wait": round(mean(waits), 2) if waits else None,
        "p90_wait": round(p90, 2) if p90 is not None else None,
        "within_sla": at_target,
        "sla_rate": round(100 * at_target / len(outcomes), 2) if outcomes else None,
    }


def simulate(tickets, plan, sla=15, hourly_rate=220):
    """Close at 17:00, let active service finish, and end all queued tickets."""
    plan = validate_plan(plan)
    if type(sla) is not int or not 1 <= sla <= 120:
        raise ValueError("Wait target must be a whole number from 1 to 120 minutes.")
    if type(hourly_rate) is not int or not 0 <= hourly_rate <= 10_000:
        raise ValueError("Hourly rate must be a whole number from ₹0 to ₹10,000.")
    if len(tickets) > MAX_TICKETS:
        raise ValueError("Simulation can compare up to 2,000 tickets per day.")
    for ticket in tickets:
        if (
            not isinstance(ticket, Ticket)
            or not 0 <= ticket.arrival < DAY
            or not 0 < ticket.service <= DAY
            or not 0 < ticket.patience <= DAY
        ):
            raise ValueError("Each ticket needs an arrival during desk hours and positive service and patience times.")

    # Ticket rows and block boundaries are events. Finishes/expirations may create new events.
    pending = [(i * BLOCK, 1, i) for i in range(len(plan))]
    waiting = deque()
    outcomes = [None] * len(tickets)
    busy = set()
    for index, ticket in enumerate(tickets):
        pending.append((ticket.arrival, 3, index))
    heapq.heapify(pending)
    staffing = 0
    while pending and pending[0][0] < DAY:
        time = pending[0][0]
        while pending and pending[0][0] == time:
            _, kind, data = heapq.heappop(pending)
            if kind == 0:
                busy.remove(data)
            elif kind == 1:
                staffing = plan[data]
            elif kind == 2:
                if outcomes[data] is None:
                    outcomes[data] = ("left", None)
            else:
                waiting.append(data)
                heapq.heappush(pending, (time + tickets[data].patience, 2, data))

        for agent in range(staffing):
            if agent in busy:
                continue
            while waiting and outcomes[waiting[0]] is not None:
                waiting.popleft()
            if not waiting:
                break
            index = waiting.popleft()
            ticket = tickets[index]
            outcomes[index] = ("served", time - ticket.arrival)
            busy.add(agent)
            heapq.heappush(pending, (time + ticket.service, 0, agent))

    final = [row if row is not None else ("closed", None) for row in outcomes]
    buckets = [[] for _ in range(DAY // SLOT)]
    for ticket, outcome in zip(tickets, final):
        buckets[int(ticket.arrival // SLOT)].append(outcome)
    staffed_hours = sum(plan) * BLOCK // 60
    return {
        **summarize(final, sla),
        "staff_hours": staffed_hours,
        "cost": hourly_rate * staffed_hours,
        "plan": list(plan),
        "slots": [
            {"time": clock(i * SLOT), "staff": plan[i * SLOT // BLOCK], **summarize(bucket, sla)}
            for i, bucket in enumerate(buckets)
        ],
    }


def compare(tickets, baseline, candidate, sla=15, hourly_rate=220):
    before = simulate(tickets, baseline, sla, hourly_rate)
    after = simulate(tickets, candidate, sla, hourly_rate)
    delta = {
        key: (round(after[key] - before[key], 2)
              if before[key] is not None and after[key] is not None else None)
        for key in ("served", "left", "closed", "mean_wait", "p90_wait", "sla_rate", "staff_hours", "cost")
    }
    return {"baseline": before, "candidate": after, "delta": delta, "sla_minutes": sla, "hourly_rate": hourly_rate}


def experiment(scenario, seed, days, baseline, candidate, sla=15, hourly_rate=220):
    """Estimate paired day-level uncertainty by resampling complete days."""
    if type(days) is not int or not 2 <= days <= 500:
        raise ValueError("Compare 2 to 500 modeled days.")
    points = []
    for day in range(days):
        day_seed = seed if day == 0 else (seed + day) % 2**32
        tickets = generate(scenario, day_seed)
        if not tickets:
            continue
        report = compare(tickets, baseline, candidate, sla, hourly_rate)
        points.append(report["delta"]["sla_rate"])
    if not points:
        raise ValueError("No modeled tickets arrived.")
    rng = Random(seed)
    samples = [mean(rng.choices(points, k=len(points))) for _ in range(1_000)]
    return {"scenario": scenario, "seed": seed, "modeled_days": len(points),
            "mean_sla_change_pp": round(mean(points), 2),
            "day_bootstrap_95_ci_pp": [round(percentile(samples, q), 2) for q in (.025, .975)],
            "daily_sla_change_pp": points,
            "staff_hours_change": (sum(candidate) - sum(baseline)) * BLOCK // 60}
