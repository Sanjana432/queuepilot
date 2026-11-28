"""Run the staffing simulator from the terminal or in the browser."""
import argparse
import csv
import json
from pathlib import Path

from .simulation import BASELINE, CANDIDATE, PROFILES, compare, experiment, generate, read_csv


def main():
    parser = argparse.ArgumentParser(description="Compare campus IT help desk staffing plans.")
    commands = parser.add_subparsers(dest="command", required=True)
    serve = commands.add_parser("serve", help="Open the local dashboard")
    serve.add_argument("--port", type=int, default=8141)
    replay = commands.add_parser("compare", help="Report both plans on one shared day")
    replay.add_argument("--csv", type=Path, help="Use this day of ticket arrivals instead of generating one")
    study = commands.add_parser("experiment", help="Repeat the comparison over multiple modeled days")
    study.add_argument("--days", type=int, default=50)
    for command in (replay, study):
        command.add_argument("--scenario", choices=PROFILES, default="semester")
        command.add_argument("--seed", type=int, default=42)
        command.add_argument("--baseline", type=int, nargs=4, default=BASELINE)
        command.add_argument("--candidate", type=int, nargs=4, default=CANDIDATE)
        command.add_argument("--sla", type=int, default=15)
        command.add_argument("--hourly-rate", type=int, default=220, help="Labor cost per staffed hour in rupees")
    args = parser.parse_args()
    try:
        if args.command == "serve":
            from .web import run
            run(args.port)
            return
        if args.command == "experiment":
            data = experiment(args.scenario, args.seed, args.days, args.baseline, args.candidate, args.sla, args.hourly_rate)
        else:
            if args.csv:
                with args.csv.open(encoding="utf-8-sig", newline="") as handle:
                    tickets = read_csv(handle)
            else:
                tickets = generate(args.scenario, args.seed)
            data = compare(tickets, args.baseline, args.candidate, args.sla, args.hourly_rate)
        print(json.dumps(data, indent=2, allow_nan=False))
    except (ValueError, OSError, csv.Error) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
