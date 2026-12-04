#!/usr/bin/env python3
"""Check CSV statements against Anix's import rules before uploading them.

The app stops at the first problem in a file. This script lists every problem it
finds, and warns about rows that Anix accepts but may count differently than you
expect. Nothing is imported and no database is changed.

When the backend's dependencies are installed (use the project's .venv Python),
the script also passes each file to the server's own parser and reports that
result. If the two ever disagree, trust the server.

    python scripts/validate_csv.py statement.csv [more.csv ...]
    .venv/bin/python scripts/validate_csv.py statement.csv           (macOS, Linux)
    .venv\\Scripts\\python.exe scripts\\validate_csv.py statement.csv  (Windows)

Exit status: 0 if Anix would accept every file, 1 if it would reject any, and 2
for usage errors.
"""
from __future__ import annotations

import argparse
import atexit
import csv
import io
import os
import re
import shutil
import sys
import tempfile
from collections import Counter, defaultdict
from datetime import date
from decimal import Decimal, InvalidOperation
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

# These rules mirror check_csv() in python_backend/app.py. When the backend can
# be imported, its CATEGORIES and RULES are used instead of the copies below.
MAX_BYTES = 2_000_000
MAX_ROWS = 1_000
MAX_AMOUNT = Decimal(1_000_000)
REQUIRED = ("date", "description", "amount")
KNOWN = REQUIRED + ("category", "transaction_id", "transaction_type", "account_label", "statement_start", "statement_end")
TYPES = ("income", "expense", "transfer", "refund", "unknown")
CATEGORIES = ["Income", "Housing", "Groceries", "Dining", "Transport", "Utilities", "Subscriptions", "Shopping", "Health", "Debt", "Savings", "Other"]
RULES = {"Housing": ("rent", "mortgage"), "Groceries": ("market", "grocery", "trader", "whole foods"), "Dining": ("cafe", "coffee", "restaurant", "pizza", "dining", "taco"), "Transport": ("transit", "fuel", "gas station", "uber", "lyft"), "Utilities": ("utility", "electric", "internet", "phone", "water bill"), "Subscriptions": ("stream", "cinema", "music", "subscription", "cloud plan"), "Shopping": ("shop", "store", "books"), "Health": ("pharmacy", "clinic", "health"), "Debt": ("loan", "credit card"), "Savings": ("savings transfer", "emergency fund")}

# Warnings are grouped so a large file prints one line per kind of issue.
OTHER = 'Will be categorized as "Other" and flagged "Check category" in Activity'
COMPACT_DATE = "Date is not written as YYYY-MM-DD; Anix accepts it, but YYYY-MM-DD is the documented format"
INCOME_NEGATIVE = 'transaction_type is income but the amount is negative; Anix counts it as "unclassified", not income'
EXPENSE_POSITIVE = 'transaction_type is expense but the amount is positive; Anix counts it as "unclassified", not spending'
REFUND_NEGATIVE = "transaction_type is refund but the amount is negative; Anix leaves it out of every total"
UNKNOWN_TYPE = 'transaction_type is unknown; Anix counts it as "unclassified"'
TRUNCATED = "transaction_id or account_label is longer than 100 characters; Anix keeps only the first 100"


class Report:
    def __init__(self, path: Path):
        self.path = path
        self.size = 0
        self.rows = 0
        self.months: Counter[str] = Counter()
        self.errors: list[str] = []
        self.warnings: list[str] = []
        self.notes: list[str] = []
        self.server: tuple[bool, str] | None = None


class Backend:
    """The server's parse_csv(), loaded against a throwaway database."""

    def __init__(self, module, http_exception):
        self.module = module
        self.http_exception = http_exception

    def parse(self, text: str) -> tuple[bool, str]:
        try:
            entries, _declared, _ignored = self.module.parse_csv(text)
        except self.http_exception as error:
            return False, str(error.detail)
        return True, f"accepted {len(entries):,} row{'s' if len(entries) != 1 else ''}"


def load_backend() -> tuple[Backend | None, str | None]:
    try:
        import fastapi  # noqa: F401  (only checks whether the backend can load)
    except ImportError:
        return None, "Run this with the project's .venv Python to also check each file with the server's parser."
    # Importing the app creates its SQLite database, so point it at a temporary file.
    directory = tempfile.mkdtemp(prefix="anix-validate-")
    atexit.register(shutil.rmtree, directory, True)
    os.environ["ANIX_DB_PATH"] = str(Path(directory) / "validate.sqlite3")
    os.environ["ANIX_AI_MODE"] = "offline"
    sys.path.insert(0, str(ROOT))
    try:
        from fastapi import HTTPException
        from python_backend import app
    except Exception as error:  # a broken environment should not hide the local checks
        return None, f"Server check skipped: the backend could not be loaded ({error})."
    return Backend(app, HTTPException), None


def describe_rows(rows: list[int]) -> str:
    shown = ", ".join(str(row) for row in rows[:10])
    more = f" and {len(rows) - 10} more" if len(rows) > 10 else ""
    return f"row{'s' if len(rows) > 1 else ''} {shown}{more}"


def adjacent(earlier: str, later: str) -> bool:
    year, month = int(earlier[:4]), int(earlier[5:])
    return later == (f"{year + 1}-01" if month == 12 else f"{year}-{month + 1:02d}")


def amount_problem(raw: str, value: Decimal | None) -> str | None:
    if value is None:
        if not raw:
            return "amount is blank"
        inner = re.fullmatch(r"\(\s*\$?([\d.,]+)\s*\)", raw)
        if inner:
            return f"amount {raw!r} uses parentheses for a negative number; write -{inner.group(1).replace(',', '')} instead"
        if re.fullmatch(r"\$?[\d.,]+\s*-", raw):
            return f"amount {raw!r} has the minus sign at the end; put it first, for example -{raw.rstrip('- ').lstrip('$').replace(',', '')}"
        return f"amount {raw!r} is not a number"
    if not value.is_finite():
        return f"amount {raw!r} is not a finite number"
    if not value:
        return "amount is zero; every row needs a non-zero amount"
    if abs(value) > MAX_AMOUNT:
        return f"amount {raw!r} is larger than 1,000,000"
    if value.as_tuple().exponent < -2:
        return f"amount {raw!r} has more than two decimal places (even trailing zeros, such as 12.500, are rejected)"
    return None


def check_text(text: str, report: Report, categories: list[str], rules: dict) -> None:
    if not text.strip():
        report.errors.append("The file is empty.")
        return
    size = len(text.encode("utf-8"))
    if size > MAX_BYTES:
        report.errors.append(f"The file is {size:,} bytes; the limit is {MAX_BYTES:,} bytes (2 MB). Split it into smaller files, for example one per month.")
        return
    flagged: dict[str, list[int]] = defaultdict(list)
    untyped = 0
    ranges: dict[tuple[date, date], int] = {}
    signatures: dict[tuple, list[int]] = defaultdict(list)
    reader = csv.DictReader(io.StringIO(text.lstrip("﻿"), newline=""), strict=True)
    line = 0  # the last record read; the header is row 1, as in the app's messages
    try:
        headers = [header.strip().lower() for header in (reader.fieldnames or [])]
        line = 1
        duplicates = sorted({header for header in headers if headers.count(header) > 1})
        if duplicates:
            names = ", ".join(repr(header) for header in duplicates)
            report.errors.append(f"Duplicate column names: {names}. Column names are not case-sensitive, so Amount and amount count as the same column.")
            return
        missing = [name for name in REQUIRED if name not in headers]
        if missing:
            report.errors.append(f"Missing required column{'s' if len(missing) > 1 else ''}: {', '.join(missing)}. The header must include date, description, and amount.")
            return
        ignored = sorted(set(headers) - set(KNOWN))
        if ignored:
            names = ", ".join("an unnamed column (is there a trailing comma in the header?)" if not name else repr(name) for name in ignored)
            report.notes.append(f"Anix ignores these columns: {names}.")
        reader.fieldnames = headers
        for line, row in enumerate(reader, 2):
            report.rows += 1
            if None in row or any(value is None for value in row.values()):
                extra = len(row.get(None) or [])
                report.errors.append(f"Row {line}: has {extra} more field{'s' if extra > 1 else ''} than the header. Put quotes around descriptions that contain commas." if extra else f"Row {line}: has fewer fields than the header.")
                continue
            problems = []
            raw_date = row["date"].strip()
            posted = None
            try:
                posted = date.fromisoformat(raw_date)
                if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", raw_date):
                    flagged[COMPACT_DATE].append(line)
            except ValueError:
                if not raw_date:
                    problems.append("date is blank")
                elif re.fullmatch(r"\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}", raw_date):
                    problems.append(f"date {raw_date!r} must be written as YYYY-MM-DD, for example 2026-10-03")
                elif re.fullmatch(r"\d{4}-\d{2}-\d{2}", raw_date):
                    problems.append(f"date {raw_date!r} is not a real calendar date")
                else:
                    problems.append(f"date {raw_date!r} is not a YYYY-MM-DD date")
            description = row["description"].strip()
            if not description:
                problems.append("description is blank")
            elif len(description) > 140:
                problems.append(f"description is {len(description)} characters long; the limit is 140")
            raw_amount = row["amount"].strip()
            try:
                value = Decimal(raw_amount.replace("$", "").replace(",", ""))
            except InvalidOperation:
                value = None
            problem = amount_problem(raw_amount, value)
            cents = None
            if problem:
                problems.append(problem)
            else:
                cents = int(value * 100)
            explicit = (row.get("category") or "").strip()
            if explicit and explicit not in categories:
                match = next((name for name in categories if name.lower() == explicit.lower()), None)
                problems.append(f"category {explicit!r} is not supported; use {match!r} (categories are case-sensitive)" if match else f"category {explicit!r} is not supported; use one of {', '.join(categories)}, or leave it blank")
            kind = (row.get("transaction_type") or "").strip().lower() or None
            if kind and kind not in TYPES:
                hint = " (debits are usually expense; credits are income or refund)" if kind in {"debit", "credit"} else ""
                problems.append(f"transaction_type {kind!r} is not supported; use income, expense, transfer, refund, or unknown, or leave it blank{hint}")
            if len((row.get("transaction_id") or "").strip()) > 100 or len((row.get("account_label") or "").strip()) > 100:
                flagged[TRUNCATED].append(line)
            start, end = (row.get("statement_start") or "").strip(), (row.get("statement_end") or "").strip()
            if bool(start) != bool(end):
                problems.append("statement_start and statement_end must both be filled in, or both be blank")
            elif start:
                try:
                    declared = (date.fromisoformat(start), date.fromisoformat(end))
                except ValueError:
                    problems.append(f"statement range {start!r} to {end!r} must use YYYY-MM-DD dates")
                else:
                    if declared[0] > declared[1]:
                        problems.append(f"statement_start {start} is after statement_end {end}")
                    elif posted and not declared[0] <= posted <= declared[1]:
                        problems.append(f"date {posted.isoformat()} is outside the declared statement range {start} to {end}")
                    ranges.setdefault(declared, line)
            if problems:
                report.errors.append(f"Row {line}: " + "; ".join(problems) + ".")
                continue
            report.months[posted.isoformat()[:7]] += 1
            signatures[(posted, cents, re.sub(r"\s+", " ", description.lower()))].append(line)
            if kind is None:
                untyped += 1
            elif kind == "income" and cents < 0:
                flagged[INCOME_NEGATIVE].append(line)
            elif kind == "expense" and cents > 0:
                flagged[EXPENSE_POSITIVE].append(line)
            elif kind == "refund" and cents < 0:
                flagged[REFUND_NEGATIVE].append(line)
            elif kind == "unknown":
                flagged[UNKNOWN_TYPE].append(line)
            category = explicit or ("Income" if cents > 0 else next((name for name in categories if name in rules and any(word in description.lower() for word in rules[name])), "Other"))
            if category == "Other":
                flagged[OTHER].append(line)
    except csv.Error as error:
        report.errors.append(f"The CSV structure is broken near row {line + 1}: {error}. Look for a quote character inside an unquoted field, or a missing closing quote. Rows after this point were not checked.")
        return
    if not report.rows:
        report.errors.append("The file has a header but no rows.")
    if report.rows > MAX_ROWS:
        report.errors.append(f"The file has {report.rows:,} rows; the limit is {MAX_ROWS:,} per import. Split it into smaller files, for example one per month.")
    if len(ranges) > 1:
        listed = "; ".join(f"{start} to {end} from row {first}" for (start, end), first in ranges.items())
        report.errors.append(f"Rows declare {len(ranges)} different statement ranges: {listed}. One file can have only one range.")
    for message, rows in flagged.items():
        report.warnings.append(f"{message}: {describe_rows(rows)}.")
    if untyped:
        report.notes.append(f"{untyped:,} row{'s have' if untyped > 1 else ' has'} no transaction_type. Anix treats positive amounts as income, negative amounts as spending, and the Savings category as a transfer. Refunds are only recognized when transaction_type is refund.")
    repeated = [rows for rows in signatures.values() if len(rows) > 1]
    if repeated:
        listed = "; ".join(describe_rows(rows) for rows in repeated[:5])
        report.notes.append(f"Identical rows (same date, amount, and description): {listed}. Anix keeps them all, which is right for repeated purchases, but check for lines duplicated by the export.")
    months = sorted(report.months)
    gaps = [f"between {earlier} and {later}" for earlier, later in zip(months, months[1:]) if not adjacent(earlier, later)]
    if gaps:
        report.notes.append(f"No months have rows {', or '.join(gaps)}. Month-to-month comparisons need adjacent months.")


def check_file(path: Path, backend: Backend | None, categories: list[str], rules: dict) -> Report:
    report = Report(path)
    data = path.read_bytes()
    report.size = len(data)
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError as error:
        text = data.decode("utf-8", errors="replace")
        report.warnings.append(f"The file is not valid UTF-8 (first bad byte at position {error.start:,}). Browsers replace such bytes when they read the file, so some descriptions will change. Save it as UTF-8 (in Excel, choose CSV UTF-8).")
    check_text(text, report, categories, rules)
    if backend:
        report.server = backend.parse(text)
    return report


def print_report(report: Report, max_errors: int) -> bool:
    print(report.path)
    summary = f"  {report.rows:,} row{'s' if report.rows != 1 else ''}, {report.size:,} bytes."
    if report.months:
        summary += " Months: " + ", ".join(f"{month} ({count})" for month, count in sorted(report.months.items())) + "."
    print(summary)
    for message in report.errors[:max_errors]:
        print(f"  error: {message}")
    if len(report.errors) > max_errors:
        print(f"  ... and {len(report.errors) - max_errors} more errors (use --max-errors to see them).")
    for message in report.warnings:
        print(f"  warning: {message}")
    for message in report.notes:
        print(f"  note: {message}")
    accepted = not report.errors
    if report.server:
        server_accepted, message = report.server
        print(f"  Server parser: {message}." if server_accepted else f'  Server parser: rejected with "{message}"')
        if server_accepted != accepted:
            print("  The checks above and the server parser disagree. Trust the server, and report this as a bug in scripts/validate_csv.py.")
        accepted = server_accepted
    if accepted:
        print("  Result: OK. Anix will accept this file." + (f" Review the {len(report.warnings)} warning{'s' if len(report.warnings) > 1 else ''} above." if report.warnings else ""))
    elif len(report.errors) > 1:
        print(f"  Result: REJECTED. Fix the {len(report.errors)} errors above; the app shows only the first one.")
    else:
        print("  Result: REJECTED. Fix the error above." if report.errors else "  Result: REJECTED.")
    return accepted


def main() -> int:
    if sys.version_info < (3, 11):
        print("validate_csv.py needs Python 3.11 or later, like the Anix backend.", file=sys.stderr)
        return 2
    sys.stdout.reconfigure(errors="replace")
    parser = argparse.ArgumentParser(description="Check CSV statements against Anix's import rules without importing them.")
    parser.add_argument("files", nargs="+", type=Path, help="CSV files to check")
    parser.add_argument("--no-server-check", action="store_true", help="skip the check with the server's own parser")
    parser.add_argument("--max-errors", type=int, default=25, metavar="N", help="errors to print per file (default 25)")
    args = parser.parse_args()
    missing = [str(path) for path in args.files if not path.is_file()]
    if missing:
        parser.error(f"not a file: {', '.join(missing)}")
    backend, note = (None, None) if args.no_server_check else load_backend()
    categories = list(backend.module.CATEGORIES) if backend else CATEGORIES
    rules = dict(backend.module.RULES) if backend else RULES
    results = []
    for index, path in enumerate(args.files):
        if index:
            print()
        results.append(print_report(check_file(path, backend, categories, rules), args.max_errors))
    if note:
        print(f"\n{note}")
    return 0 if all(results) else 1


if __name__ == "__main__":
    sys.exit(main())
