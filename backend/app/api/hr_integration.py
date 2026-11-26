"""Read-only data feed for the EPIC HR Management System.

The HR system reads the Director Dashboard figures (company, department and individual task
performance) and the Executive Department Tracker (company budget, departmental budgets, spending,
revenue) so HR can appraise staff, award certificates and compare budgets.

Security:
* Off until HR_INTEGRATION_API_KEY is set in the backend .env (at least 24 characters).
* The HR system sends the same key in the X-Integration-Key header. Nothing here can change data.
* No passwords, tokens or personal details beyond name, work email, position and department are sent.
"""
import hmac
import os
from datetime import datetime, timezone

from flask import Blueprint, jsonify, request

from .executive_performance import department_performance_payload
from .performance_overview import performance_overview_payload

hr_integration_bp = Blueprint("hr_integration", __name__)

MIN_KEY_LENGTH = 24


def _check_key():
    """None if the caller may continue, else an error response."""
    expected = (os.environ.get("HR_INTEGRATION_API_KEY") or "").strip()
    if len(expected) < MIN_KEY_LENGTH:
        return jsonify({"error": "The HR integration is switched off on this server."}), 503
    supplied = (request.headers.get("X-Integration-Key") or "").strip()
    if not supplied:
        auth = request.headers.get("Authorization") or ""
        if auth.lower().startswith("bearer "):
            supplied = auth[7:].strip()
    if not supplied or not hmac.compare_digest(supplied.encode("utf-8"), expected.encode("utf-8")):
        return jsonify({"error": "Invalid integration key."}), 401
    return None


def _parse_day(value):
    if not value:
        return None
    try:
        return datetime.strptime(value.strip(), "%Y-%m-%d").date()
    except ValueError:
        return None


def _now():
    return datetime.now(timezone.utc).isoformat()


def _employee_summary(emp):
    return {
        "id": emp.get("id"),
        "full_name": emp.get("full_name") or "",
        "email": (emp.get("email") or "").strip().lower(),
        "personal_email": (emp.get("personal_email") or "").strip().lower(),
        "employee_id_code": emp.get("employee_id_code") or "",
        "position": emp.get("position") or "",
        "department_name": emp.get("department_name") or "",
        "role": emp.get("role") or "",
    }


@hr_integration_bp.route("/integration/hr/performance", methods=["GET"])
def hr_performance_feed():
    """Director Dashboard figures. Optional ?start=YYYY-MM-DD&end=YYYY-MM-DD limits tasks to a period."""
    denied = _check_key()
    if denied:
        return denied
    start = _parse_day(request.args.get("start"))
    end = _parse_day(request.args.get("end"))
    data = performance_overview_payload(start=start, end=end)
    return jsonify({
        "generated_at": _now(),
        "period": {"start": start.isoformat() if start else None, "end": end.isoformat() if end else None},
        "company_perf": data["company_perf"],
        "avg_score": data["avg_score"],
        "departments": [
            {
                "name": (row["dept"] or {}).get("name") or "",
                "code": (row["dept"] or {}).get("code") or "",
                "staff_count": row["empCount"],
                "perf": row["perf"],
            }
            for row in data["department_rankings"]
        ],
        "employees": [
            {"employee": _employee_summary(row["employee"]), "perf": row["perf"]}
            for row in data["all_perfs"]
        ],
    })


@hr_integration_bp.route("/integration/hr/budget", methods=["GET"])
def hr_budget_feed():
    """Executive Department Tracker figures (budgets, spending, revenue, tasks and DPCI per department)."""
    denied = _check_key()
    if denied:
        return denied
    data = department_performance_payload()
    departments = []
    for d in data["departments"]:
        row = {k: v for k, v in d.items() if k not in ("recent_records",)}
        departments.append(row)
    summary = dict(data["summary"])
    for key in ("top_earning_dept", "top_profit_dept", "highest_spending_dept"):
        item = summary.get(key)
        summary[key] = (item or {}).get("dept", {}).get("name") if item else None
    return jsonify({
        "generated_at": _now(),
        "company_budget": data["company_budget"],
        "summary": summary,
        "departments": departments,
    })
