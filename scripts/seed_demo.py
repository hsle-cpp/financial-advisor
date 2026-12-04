#!/usr/bin/env python3
"""Generate several months of synthetic Anix statements, and optionally import them.

Writes one CSV per month in Anix's import format, with every optional column
filled in, so the month selector, month-to-month comparisons, recurring-charge
candidates, transfers, refunds, and the "Check category" flow all have data.
Each month is generated from --seed and the month itself, so the same command
always produces the same files, and a month's rows do not depend on --months.

    python scripts/seed_demo.py                          # 6 months ending last month
    python scripts/seed_demo.py --months 12 --end 2026-11 --seed class-demo
    python scripts/seed_demo.py --api http://127.0.0.1:8080 --grant-consent

--api imports the files into whatever database that API is using. The start
scripts use data/anix-dev.sqlite3 unless ANIX_DB_PATH says otherwise.
Importing the same file twice is safe: Anix recognizes the replay and adds nothing.
Only the Python standard library is needed.
"""
from __future__ import annotations

import argparse
import calendar
import csv
import json
import random
import re
import sys
import urllib.error
import urllib.request
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
COLUMNS = ["date", "description", "amount", "category", "transaction_type", "transaction_id", "account_label", "statement_start", "statement_end"]
ACCOUNT = "Demo checking"

# Descriptions are chosen to hit the backend's category rules, except UNLISTED,
# which matches none of them and so lands in Other for the "Check category" flow.
GROCERIES = ["Greenleaf Market groceries", "Northside Grocery", "Harbor Market"]
DINING = ["Corner Cafe", "Blue Door restaurant", "Taco stand", "Slice pizza", "Morning coffee bar"]
SHOPPING = ["Hardware store", "Book shop", "Corner shop"]
UNLISTED = ["Riverside Studio", "Northgate Kiosk", "Summit Climbing gym", "Lakeside parking"]


def cents_text(cents: int) -> str:
    sign = "-" if cents < 0 else ""
    return f"{sign}{abs(cents) // 100}.{abs(cents) % 100:02d}"


def month_rows(period: str, seed: str) -> list[dict]:
    rng = random.Random(f"{seed}:{period}")
    year, month = int(period[:4]), int(period[5:])
    last = calendar.monthrange(year, month)[1]
    rows = []

    def add(day: int, description: str, cents: int, kind: str, category: str = "") -> None:
        rows.append({"day": min(day, last), "description": description, "cents": cents, "kind": kind, "category": category})

    # Fixed amounts repeat every month, so they become recurring-charge candidates.
    add(1, "Payroll deposit", 195000, "income")
    add(15, "Payroll deposit", 195000, "income")
    add(2, "Apartment rent", -142500, "expense")
    add(4, "City Transit pass", -7800, "expense")
    add(11, "StreamNow subscription", -1599, "expense")
    add(12, "Phone plan", -4500, "expense")
    add(16, "Savings transfer", -25000, "transfer")
    add(19, "Internet utility", -6200, "expense")
    add(20, "Cloud plan storage", -299, "expense")
    add(25, "Credit card payment", -15000, "expense")
    # Variable spending changes from month to month.
    add(rng.randint(5, 8), "Electric utility", -rng.randint(6500, 12500), "expense")
    for _ in range(rng.randint(4, 6)):
        add(rng.randint(1, last), rng.choice(GROCERIES), -rng.randint(3500, 16500), "expense")
    for _ in range(rng.randint(3, 8)):
        add(rng.randint(1, last), rng.choice(DINING), -rng.randint(600, 6500), "expense")
    for _ in range(rng.randint(1, 3)):
        add(rng.randint(1, last), "Gas station fuel", -rng.randint(2800, 5800), "expense")
    for _ in range(rng.randint(0, 3)):
        add(rng.randint(1, last), rng.choice(SHOPPING), -rng.randint(1200, 14000), "expense")
    if rng.random() < 0.5:
        add(rng.randint(1, last), "Pharmacy", -rng.randint(800, 4500), "expense")
    if rng.random() < 0.2:
        add(rng.randint(1, last), "Family clinic copay", -2500, "expense")
    for _ in range(rng.randint(1, 2)):
        add(rng.randint(1, last), rng.choice(UNLISTED), -rng.randint(500, 6000), "expense")
    if rng.random() < 0.35:
        add(rng.randint(10, last), "Book shop refund", rng.randint(1000, 6000), "refund", "Shopping")
    if month == 12:
        for _ in range(2):
            add(rng.randint(1, 23), "Gift shop", -rng.randint(4000, 12000), "expense")

    rows.sort(key=lambda row: row["day"])  # stable, so same-day rows keep their order
    start, end = f"{period}-01", f"{period}-{last:02d}"
    return [{
        "date": f"{period}-{row['day']:02d}",
        "description": row["description"],
        "amount": cents_text(row["cents"]),
        "category": row["category"],
        "transaction_type": row["kind"],
        "transaction_id": f"demo-{period}-{index:03d}",
        "account_label": ACCOUNT,
        "statement_start": start,
        "statement_end": end,
    } for index, row in enumerate(rows, 1)]


def periods_ending(end: str, count: int) -> list[str]:
    year, month = int(end[:4]), int(end[5:])
    result = []
    for _ in range(count):
        result.append(f"{year:04d}-{month:02d}")
        year, month = (year - 1, 12) if month == 1 else (year, month - 1)
    return result[::-1]


def previous_month() -> str:
    today = date.today()
    return f"{today.year - 1}-12" if today.month == 1 else f"{today.year}-{today.month - 1:02d}"


def period_arg(value: str) -> str:
    if not re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", value):
        raise argparse.ArgumentTypeError("use YYYY-MM, for example 2026-11")
    return value


def call(base: str, path: str, payload: dict | None = None) -> dict:
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    request = urllib.request.Request(base + path, data=data, headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            return json.load(response)
    except urllib.error.HTTPError as error:
        try:
            detail = json.loads(error.read().decode("utf-8")).get("detail", "")
        except ValueError:
            detail = ""
        raise SystemExit(f"{path}: HTTP {error.code} {detail}".rstrip())
    except urllib.error.URLError as error:
        raise SystemExit(f"Could not reach the Anix API at {base} ({error.reason}). Start Anix first with ./scripts/start.sh or .\\scripts\\start.ps1.")


def import_files(base: str, files: list[Path], grant_consent: bool) -> None:
    if not call(base, "/api/state")["consent"]:
        if not grant_consent:
            raise SystemExit("Analysis consent is off in this Anix profile, so imports are refused. Re-run with --grant-consent to turn it on (the same as ticking the consent box when you add a statement).")
        call(base, "/api/consent", {"consent": True})
        print("Turned on analysis consent.")
    for path in files:
        result = call(base, "/api/imports", {"filename": path.name, "csv": path.read_text(encoding="utf-8")})["importResult"]
        if result["replayed"]:
            print(f"Skipped {path.name}: already imported.")
        else:
            print(f"Imported {path.name}: {result['acceptedCount']} rows.")


def main() -> int:
    parser = argparse.ArgumentParser(description="Generate several months of synthetic Anix statements.")
    parser.add_argument("--months", type=int, default=6, help="how many months to generate, 1 to 24 (default 6)")
    parser.add_argument("--end", type=period_arg, default=previous_month(), metavar="YYYY-MM", help="last month to generate (default: last calendar month)")
    parser.add_argument("--seed", default="anix", help="any text; the same seed gives the same data (default anix)")
    parser.add_argument("--out", type=Path, default=ROOT / "data" / "demo-statements", help="folder for the CSV files (default data/demo-statements, which Git ignores)")
    parser.add_argument("--api", metavar="URL", help="also import the files into a running Anix API, such as http://127.0.0.1:8080")
    parser.add_argument("--grant-consent", action="store_true", help="with --api, turn on analysis consent if it is off")
    args = parser.parse_args()
    if not 1 <= args.months <= 24:
        parser.error("--months must be between 1 and 24")
    if args.grant_consent and not args.api:
        parser.error("--grant-consent only applies with --api")
    if args.api and not re.fullmatch(r"https?://[^/\s]+", args.api.rstrip("/")):
        parser.error("--api must be a base URL such as http://127.0.0.1:8080")

    args.out.mkdir(parents=True, exist_ok=True)
    files = []
    for period in periods_ending(args.end, args.months):
        rows = month_rows(period, args.seed)
        path = args.out / f"anix-demo-{period}.csv"
        with path.open("w", encoding="utf-8", newline="") as handle:
            writer = csv.DictWriter(handle, fieldnames=COLUMNS, lineterminator="\n")
            writer.writeheader()
            writer.writerows(rows)
        files.append(path)
        print(f"Wrote {path} ({len(rows)} rows).")
    if args.api:
        import_files(args.api.rstrip("/"), files, args.grant_consent)
        print("Done. Open Anix and choose a month from the Viewing list.")
    else:
        print("Import these files with Add statement, or re-run with --api to import them into a running Anix API.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
