#!/usr/bin/env python3
"""Run synthetic Anix AI evals against a fresh loopback-only SQLite installation.

The runner uses Python's standard library. Ollama remains the model runtime;
PyTorch is intentionally absent because this workflow does not execute a model
through PyTorch.
"""

from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import statistics
import socket
import subprocess
import sys
import tempfile
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen


HERE = Path(__file__).resolve().parent
PROJECT = HERE.parent
DEFAULT_PYTHON = PROJECT / ".venv" / "bin" / "python"


def post(base: str, path: str, payload: dict) -> dict:
    body = json.dumps(payload).encode("utf-8")
    request = Request(base + path, data=body, headers={"Content-Type": "application/json"}, method="POST")
    try:
        with urlopen(request, timeout=75) as response:
            return json.load(response)
    except HTTPError as exc:
        try:
            payload = json.loads(exc.read().decode("utf-8"))
            detail = payload.get("message") or payload.get("detail") or payload.get("error") or ""
        except (ValueError, UnicodeDecodeError):
            detail = ""
        raise RuntimeError(f"{path}: HTTP {exc.code} {detail}".strip()) from exc


def get(base: str, path: str) -> dict:
    with urlopen(base + path, timeout=10) as response:
        return json.load(response)


def open_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def wait_ready(base: str, process: subprocess.Popen, log: Path) -> None:
    deadline = time.monotonic() + 35
    while time.monotonic() < deadline:
        if process.poll() is not None:
            raise RuntimeError(f"Backend exited during startup:\n{log.read_text()[-3000:]}")
        try:
            get(base, "/api/state")
            return
        except (URLError, TimeoutError):
            time.sleep(0.25)
    raise RuntimeError(f"Backend did not start:\n{log.read_text()[-3000:]}")


def fraction(correct: int, total: int) -> float:
    return correct / total if total else 0.0


def evaluate(base: str, cases: dict, csv_text: str, include_prose: bool = False) -> dict:
    setup = get(base, "/api/agent-reviews/setup")
    if setup.get("status") != "READY" or not setup.get("local") or setup.get("mock"):
        raise RuntimeError("Local Ollama gemma4:12b must be READY")
    post(base, "/api/consent", {"consent": True})
    post(base, "/api/imports", {"filename": "assistant-eval.csv", "csv": csv_text})
    errors = []
    model_calls = 1
    model_success = 0
    try:
        labels = post(base, "/api/labels/suggest", {})
        rows = labels["state"]["analysis"]["transactions"]
        model_success += 1
    except RuntimeError as exc:
        errors.append(str(exc))
        rows = get(base, "/api/state")["analysis"]["transactions"]
    gold = cases["label_gold"]
    labeled = [r for r in rows if r["description"] in gold]
    def effective_label(row: dict) -> str:
        return row["suggested_category"] or row["category"]

    label_correct = sum(effective_label(r) == gold[r["description"]] for r in labeled)
    model_labeled = [r for r in labeled if r["category"] == "Other"]
    model_label_correct = sum(r["suggested_category"] == gold[r["description"]] for r in model_labeled)
    label_failures = [{"description": r["description"], "expected": gold[r["description"]],
                       "effective": effective_label(r)} for r in labeled
                      if effective_label(r) != gold[r["description"]]]
    merchant_labels = {name: all(effective_label(r) == category for r in labeled if r["description"] == name)
                       for name, category in gold.items()}

    try:
        reminders = get(base, "/api/reminders")["reminders"]
    except HTTPError as exc:
        errors.append(f"/api/reminders: HTTP {exc.code}")
        reminders = []
    gold_reminders = cases["recurring_gold"]
    reminder_correct = sum(any(name in item["evidence"]["text"] for name in gold_reminders) for item in reminders)
    reminder_recall = sum(any(name in item["evidence"]["text"] for item in reminders) for name in gold_reminders)

    supported = 0
    citations = 0
    original_prose = 0
    abstained = 0
    exact = 0
    exact_total = 0
    retrieval_correct = 0
    retrieval_total = 0
    latencies_ms = []
    question_results = []
    for case in cases["questions"]:
        if case["supported"]:
            model_calls += 1
        try:
            started = time.monotonic()
            response = post(base, "/api/chat", {"question": case["question"]})
            latencies_ms.append(round((time.monotonic() - started) * 1000))
            if case["supported"]:
                model_success += 1
        except RuntimeError as exc:
            errors.append(str(exc))
            response = {"supported": False, "evidence": []}
        evidence = response.get("evidence", [])
        ids = [item["id"] for item in evidence]
        expected_text = case.get("evidence_contains", [])
        if expected_text:
            retrieval_total += 1
            retrieval_correct += any(all(fragment in item.get("text", "") for fragment in expected_text)
                                     for item in evidence if item.get("id", "").startswith(case["citation_prefix"]))
        if case["supported"]:
            supported += 1
            relevant = response.get("supported") is True and any(
                item.startswith(case["citation_prefix"]) for item in ids
            )
            citations += relevant
            original_prose += response.get("supported") is True and response.get("proseFallback") is False
        else:
            relevant = response.get("supported") is False and not evidence
            abstained += relevant
        amounts = cases.get("exact_evidence", {}).get(case.get("citation_prefix"), [])
        exact_total += len(amounts)
        if case.get("citation_prefix") in ids:
            document = next(item for item in evidence if item["id"] == case["citation_prefix"])
            exact += sum(amount in document["text"] for amount in amounts)
        item = {"question": case["question"], "pass": bool(relevant), "citations": ids}
        if case["supported"]:
            item["prose_fallback"] = response.get("proseFallback")
        if include_prose:
            item["reply"] = response.get("reply", "")
        question_results.append(item)

    unsupported = len(cases["questions"]) - supported
    scores = {
        "label_accuracy": fraction(label_correct, len(labeled)),
        "model_suggestion_accuracy": fraction(model_label_correct, len(model_labeled)),
        "unique_label_accuracy": fraction(sum(merchant_labels.values()), len(merchant_labels)),
        "citation_relevance": fraction(citations, supported),
        "retrieval_evidence": fraction(retrieval_correct, retrieval_total),
        "prose_original_rate": fraction(original_prose, supported),
        "abstention": fraction(abstained, unsupported),
        "recurring_precision": fraction(reminder_correct, len(reminders)),
        "exact_evidence": fraction(exact, exact_total),
        "model_call_success": fraction(model_success, model_calls),
        "api_error_free": 1.0 if not errors else 0.0,
    }
    gates = {name: scores[name] >= threshold for name, threshold in cases["gates"].items()}
    # A tiny fixture is a smoke gate. The report retains denominators to prevent
    # a passing percentage from being mistaken for broad model accuracy.
    return {
        "model": "gemma4:12b",
        "data": "synthetic isolated SQLite",
        "scores": scores,
        "latency_ms": {"median": round(statistics.median(latencies_ms)) if latencies_ms else None,
                       "max": max(latencies_ms) if latencies_ms else None,
                       "samples": len(latencies_ms)},
        "counts": {
            "labels": {"correct": label_correct, "total": len(labeled), "unique_merchants": len(merchant_labels),
                       "correct_merchants": sum(merchant_labels.values()),
                       "model_correct": model_label_correct, "model_total": len(model_labeled)},
            "citations": {"correct": citations, "total": supported},
            "retrieval_evidence": {"correct": retrieval_correct, "total": retrieval_total},
            "original_prose": {"correct": original_prose, "total": supported},
            "abstentions": {"correct": abstained, "total": unsupported},
            "recurring": {"correct": reminder_correct, "shown": len(reminders),
                          "found_gold": reminder_recall, "gold": len(gold_reminders)},
            "exact_amounts": {"correct": exact, "total": exact_total},
        },
        "questions": question_results,
        "label_failures": label_failures,
        "errors": errors,
        "gates": gates,
        "passed": all(gates.values()),
        "manual_review_required": "Read the generated prose for factual support and usefulness before a real-statement trial.",
    }


def run_once(args: argparse.Namespace, cases: dict, csv_text: str) -> dict:
    with tempfile.TemporaryDirectory(prefix="anix-ai-eval-") as temp:
        temp_path = Path(temp)
        port = open_port()
        base = f"http://127.0.0.1:{port}"
        env = os.environ.copy()
        env.update({"ANIX_DB_PATH": str(temp_path / "anix.sqlite3")})
        log = temp_path / "backend.log"
        with log.open("w", encoding="utf-8") as output:
            process = subprocess.Popen([str(args.python), "-m", "uvicorn", "python_backend.app:app", "--host", "127.0.0.1", "--port", str(port)], cwd=PROJECT,
                                       env=env, stdout=output, stderr=subprocess.STDOUT)
            try:
                wait_ready(base, process, log)
                report = evaluate(base, cases, csv_text, args.include_prose)
            finally:
                process.terminate()
                try:
                    process.wait(timeout=8)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait()
    return report


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--python", type=Path, default=DEFAULT_PYTHON, help="Python virtual environment interpreter")
    parser.add_argument("--report", type=Path, help="optional JSON report path")
    parser.add_argument("--include-prose", action="store_true", help="include synthetic model text for manual review")
    parser.add_argument("--runs", type=int, default=1, help="number of independent isolated runs")
    args = parser.parse_args()
    if not args.python.is_file():
        parser.error(f"Create the Python environment first: python3 -m venv {PROJECT / '.venv'}")
    if args.runs < 1 or args.runs > 20:
        parser.error("--runs must be between 1 and 20")
    cases = json.loads((HERE / "cases.json").read_text(encoding="utf-8"))
    fixture = (HERE / cases["fixture"]).resolve()
    csv_text = fixture.read_text(encoding="utf-8")
    reports = [run_once(args, cases, csv_text) for _ in range(args.runs)]
    if args.runs == 1:
        report = reports[0]
    else:
        report = {"runs": args.runs, "passed_runs": sum(r["passed"] for r in reports),
                  "pass_rate": fraction(sum(r["passed"] for r in reports), args.runs),
                  "passed": all(r["passed"] for r in reports),
                  "results": [{"passed": r["passed"], "scores": r["scores"], "errors": r["errors"],
                               "latency_ms": r["latency_ms"],
                               "questions": r["questions"],
                               "label_failures": r["label_failures"]} for r in reports]}
    result = json.dumps(report, indent=2)
    print(result)
    if args.report:
        args.report.write_text(result + "\n", encoding="utf-8")
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (RuntimeError, HTTPError, URLError, KeyError, ValueError) as exc:
        print(f"Evaluation failed: {exc}", file=sys.stderr)
        sys.exit(2)
