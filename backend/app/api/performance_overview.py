import calendar
import json
from datetime import date, datetime
from flask import Blueprint, jsonify, request
from flask_jwt_extended import jwt_required

from ..extensions import db
from ..models import AuditLog, Department, Employee, Task, TaskTargetConfig
from ..utils.performance import DEFAULT_MONTHLY_TASK_TARGET, calculate_weighted_performance
from .generic import current_user

performance_overview_bp = Blueprint("performance_overview", __name__)

TARGET_ADMIN_ROLES = {
    "Super Administrator",
    "Chief Executive Officer",
    "Administrator",
    "Director of Operations",
}


def _ensure_target_config_table():
    try:
        TaskTargetConfig.__table__.create(db.engine, checkfirst=True)
    except Exception:
        pass


def _get_target_config():
    _ensure_target_config_table()
    try:
        return TaskTargetConfig.query.order_by(TaskTargetConfig.updated_date.desc()).first()
    except Exception:
        return None


def _get_default_monthly_target():
    cfg = _get_target_config()
    if cfg and cfg.default_monthly_target and cfg.default_monthly_target > 0:
        return int(cfg.default_monthly_target)
    return DEFAULT_MONTHLY_TASK_TARGET


def _is_admin_employee(emp):
    if not emp:
        return False
    role = getattr(emp, "role", "") or ""
    email = (getattr(emp, "email", "") or "").lower()
    return role in ("Super Administrator", "Administrator") or email == "epiccons.za@gmail.com"


def _get_user_employee(user):
    if not user:
        return None
    return Employee.query.filter(
        (Employee.user_id == user.id) | (Employee.email == user.email)
    ).first()


def _can_manage_targets(user, emp=None):
    """Super Admin, CEO, Admin, Director of Operations, or Department Manager."""
    if not user:
        return False, False  # (can_manage, is_global_admin)
    if getattr(user, "role", "") == "admin":
        return True, True
    email = (getattr(user, "email", "") or "").lower().strip()
    if email in ("epiccons.za@gmail.com", "cmutovhe@epicnetworkgroup.com", "ceo.test@epicnetworkgroup.com"):
        return True, True
    emp = emp or _get_user_employee(user)
    if not emp or emp.status != "active":
        return False, False
    emp_role = (emp.role or "").strip()
    emp_pos = (emp.position or "").strip().lower()
    if emp_role in TARGET_ADMIN_ROLES or any(
        term in emp_pos for term in ("chief executive officer", "ceo", "chief executive", "managing director")
    ):
        return True, True
    if emp_role == "Department Manager":
        return True, False
    return False, False


def _safe_json_list(val):
    if not val:
        return []
    if isinstance(val, list):
        return val
    if isinstance(val, str):
        try:
            parsed = json.loads(val)
            return parsed if isinstance(parsed, list) else []
        except Exception:
            return []
    return []


def _resolve_period_window(period="monthly", month_str=None, start=None, end=None):
    """Returns (normalized_period, start_date, end_date, months_multiplier, period_label)."""
    if start or end:
        if start and end:
            months = max(1, (end.year - start.year) * 12 + (end.month - start.month) + 1)
            label = f"{start.isoformat()} to {end.isoformat()}"
        else:
            months = 1
            label = (start or end).isoformat()
        return "custom", start, end, months, label

    p = (period or "monthly").strip().lower()
    today = date.today()

    if p in ("all", "all_time", "all-time"):
        return "all", None, None, None, "All Time"

    if p in ("annual", "yearly", "year"):
        s = date(today.year, 1, 1)
        e = date(today.year, 12, 31)
        return "annual", s, e, 12, f"Annual — {today.year}"

    if p in ("quarterly", "quarter"):
        q = (today.month - 1) // 3
        first_month = q * 3 + 1
        last_month = first_month + 2
        s = date(today.year, first_month, 1)
        e = date(today.year, last_month, calendar.monthrange(today.year, last_month)[1])
        return "quarterly", s, e, 3, f"Q{q + 1} {today.year}"

    # Default: monthly
    year, month = today.year, today.month
    if month_str:
        try:
            parts = month_str.strip().split("-")
            year = int(parts[0])
            month = int(parts[1])
            if not (1 <= month <= 12):
                year, month = today.year, today.month
        except Exception:
            year, month = today.year, today.month

    s = date(year, month, 1)
    e = date(year, month, calendar.monthrange(year, month)[1])
    label = s.strftime("%B %Y")
    return "monthly", s, e, 1, label


def _task_dates(task):
    """When a task was assigned, when it is due and when it was completed (whichever are known)."""
    out = []
    for value in (
        getattr(task, "created_date", None),
        getattr(task, "deadline", None),
        getattr(task, "completed_date", None),
    ):
        if value:
            out.append(value.date() if isinstance(value, datetime) else value)
    return out


def _person_ids(emp):
    """Tasks can be assigned to a person's employee record or to their user account (as on "My Tasks")."""
    return {i for i in (emp.id, getattr(emp, "user_id", None)) if i}


def _effective_emp_monthly_target(emp, dept_target_map, default_target):
    if getattr(emp, "monthly_task_target", None) and int(emp.monthly_task_target) > 0:
        return int(emp.monthly_task_target)
    if emp.department_id and dept_target_map.get(emp.department_id):
        return int(dept_target_map[emp.department_id])
    for did in _safe_json_list(emp.department_ids):
        if dept_target_map.get(did):
            return int(dept_target_map[did])
    return int(default_target)


@performance_overview_bp.route("/performance/overview", methods=["GET"])
@jwt_required()
def get_performance_overview():
    user = current_user()
    if not user:
        return jsonify({"error": "Unauthorized"}), 401

    period = request.args.get("period", "monthly")
    month_str = request.args.get("month")
    start_str = request.args.get("start")
    end_str = request.args.get("end")

    start = None
    end = None
    if start_str:
        try:
            start = datetime.strptime(start_str.strip(), "%Y-%m-%d").date()
        except ValueError:
            pass
    if end_str:
        try:
            end = datetime.strptime(end_str.strip(), "%Y-%m-%d").date()
        except ValueError:
            pass

    return jsonify(performance_overview_payload(start=start, end=end, period=period, month_str=month_str))


@performance_overview_bp.route("/performance/task-targets", methods=["GET", "POST", "PUT", "PATCH"])
@jwt_required()
def manage_task_targets():
    user = current_user()
    if not user:
        return jsonify({"error": "Unauthorized"}), 401

    emp = _get_user_employee(user)
    can_manage, is_global = _can_manage_targets(user, emp)
    _ensure_target_config_table()
    cfg = _get_target_config()
    default_target = _get_default_monthly_target()

    if request.method == "GET":
        all_departments = Department.query.filter(
            (Department.status == "active") | (Department.status.is_(None))
        ).order_by(Department.name.asc()).all()
        all_employees = Employee.query.filter(Employee.status == "active").order_by(Employee.full_name.asc()).all()
        eval_employees = [e for e in all_employees if not _is_admin_employee(e)]

        dept_target_map = {
            d.id: int(d.monthly_task_target)
            for d in all_departments
            if getattr(d, "monthly_task_target", None) and int(d.monthly_task_target) > 0
        }

        return jsonify({
            "default_monthly_target": default_target,
            "notes": (cfg.notes or "") if cfg else "",
            "updated_by_name": (cfg.updated_by_name or "") if cfg else "",
            "updated_date": cfg.updated_date.isoformat() if (cfg and cfg.updated_date) else None,
            "can_manage": can_manage,
            "is_global_admin": is_global,
            "departments": [
                {
                    "id": d.id,
                    "name": d.name,
                    "monthly_task_target": d.monthly_task_target,
                    "effective_target": int(d.monthly_task_target) if (d.monthly_task_target and int(d.monthly_task_target) > 0) else default_target,
                }
                for d in all_departments
            ],
            "employees": [
                {
                    "id": e.id,
                    "full_name": e.full_name,
                    "department_id": e.department_id,
                    "department_name": e.department_name or "",
                    "role": e.role,
                    "monthly_task_target": e.monthly_task_target,
                    "effective_target": _effective_emp_monthly_target(e, dept_target_map, default_target),
                }
                for e in eval_employees
            ],
        })

    if not can_manage:
        return jsonify({"error": "Only leadership or department managers can update task targets."}), 403

    data = request.get_json(silent=True) or {}
    performer_name = getattr(user, "full_name", "") or getattr(user, "email", "Administrator")

    # 1. Company-wide default monthly target (global admins only)
    if "default_monthly_target" in data and data["default_monthly_target"] is not None:
        if not is_global:
            return jsonify({"error": "Only Executives or Administrators can change the company-wide default target."}), 403
        try:
            new_default = int(data["default_monthly_target"])
        except (ValueError, TypeError):
            return jsonify({"error": "Default monthly task target must be a whole number."}), 400
        if new_default < 1 or new_default > 500:
            return jsonify({"error": "Default monthly task target must be between 1 and 500 tasks."}), 400

        notes = (data.get("notes") or "").strip() if "notes" in data else (cfg.notes if cfg else "")
        if not cfg:
            cfg = TaskTargetConfig(
                default_monthly_target=new_default,
                notes=notes,
                updated_by_id=user.id,
                updated_by_name=performer_name,
            )
            db.session.add(cfg)
        else:
            cfg.default_monthly_target = new_default
            cfg.notes = notes
            cfg.updated_by_id = user.id
            cfg.updated_by_name = performer_name
        default_target = new_default

    # Manager's managed department IDs (if not global admin)
    managed_dept_ids = set()
    if not is_global and emp:
        if emp.department_id:
            managed_dept_ids.add(emp.department_id)
        for did in _safe_json_list(emp.department_ids):
            managed_dept_ids.add(did)
        for d in Department.query.filter_by(manager_id=emp.id).all():
            managed_dept_ids.add(d.id)

    # 2. Optional Department-specific overrides
    dept_updates = data.get("department_targets")
    updated_depts = 0
    if isinstance(dept_updates, list):
        for item in dept_updates:
            dept_id = item.get("department_id") or item.get("id")
            if not dept_id:
                continue
            if not is_global and dept_id not in managed_dept_ids:
                continue
            dept = Department.query.get(dept_id)
            if not dept:
                continue
            raw_val = item.get("monthly_task_target")
            if raw_val in (None, "", 0, "0"):
                dept.monthly_task_target = None
                updated_depts += 1
            else:
                try:
                    val = int(raw_val)
                    if val < 1 or val > 500:
                        return jsonify({"error": f"Target for {dept.name} must be between 1 and 500."}), 400
                    dept.monthly_task_target = val
                    updated_depts += 1
                except (ValueError, TypeError):
                    return jsonify({"error": f"Invalid target value for {dept.name}."}), 400

    # 3. Optional Individual Employee overrides
    emp_updates = data.get("employee_targets")
    updated_emps = 0
    if isinstance(emp_updates, list):
        for item in emp_updates:
            emp_id = item.get("employee_id") or item.get("id")
            if not emp_id:
                continue
            target_emp = Employee.query.get(emp_id)
            if not target_emp:
                continue
            if not is_global:
                emp_depts = {target_emp.department_id} | set(_safe_json_list(target_emp.department_ids))
                if not (emp_depts & managed_dept_ids):
                    continue
            raw_val = item.get("monthly_task_target")
            if raw_val in (None, "", 0, "0"):
                target_emp.monthly_task_target = None
                updated_emps += 1
            else:
                try:
                    val = int(raw_val)
                    if val < 1 or val > 500:
                        return jsonify({"error": f"Target for {target_emp.full_name} must be between 1 and 500."}), 400
                    target_emp.monthly_task_target = val
                    updated_emps += 1
                except (ValueError, TypeError):
                    return jsonify({"error": f"Invalid target value for {target_emp.full_name}."}), 400

    db.session.commit()

    try:
        details = f"Company default monthly target: {default_target} tasks/month"
        if updated_depts:
            details += f"; updated {updated_depts} department target(s)"
        if updated_emps:
            details += f"; updated {updated_emps} employee target(s)"
        audit = AuditLog(
            action="Updated Task Performance Targets",
            entity_type="TaskTargetConfig",
            entity_id=cfg.id if cfg else "targets",
            entity_name="Monthly Task Targets",
            performed_by_id=user.id,
            performed_by_name=performer_name,
            details=details,
        )
        db.session.add(audit)
        db.session.commit()
    except Exception:
        pass

    return jsonify({
        "message": f"Task targets saved (Default: {default_target} tasks/month).",
        "default_monthly_target": default_target,
    }), 200


def performance_overview_payload(start=None, end=None, period="monthly", month_str=None):
    """Company, department and individual task performance benchmarked against configured task targets.

    start / end (dates, optional) keep only tasks assigned, due or completed in that range.
    Shared by the Performance page, Director Dashboard, and the read-only HR integration feed.
    """
    norm_period, period_start, period_end, period_months, period_label = _resolve_period_window(
        period=period, month_str=month_str, start=start, end=end
    )

    default_monthly_target = _get_default_monthly_target()

    # Query all active records
    all_tasks_unfiltered = Task.query.filter(
        (Task.deleted == False) | (Task.deleted.is_(None))
    ).all()

    if period_start or period_end:
        def _in_range(t):
            dates = _task_dates(t)
            if not dates:
                return False
            return any((period_start is None or d >= period_start) and (period_end is None or d <= period_end) for d in dates)
        all_tasks = [t for t in all_tasks_unfiltered if _in_range(t)]
    else:
        all_tasks = all_tasks_unfiltered

    # For All Time, derive active months multiplier from the span of recorded tasks (minimum 1 month)
    if period_months is None:
        distinct_months = set()
        for t in all_tasks:
            for d in _task_dates(t):
                distinct_months.add((d.year, d.month))
        period_months = max(1, len(distinct_months))

    all_departments = Department.query.filter(
        (Department.status == "active") | (Department.status.is_(None))
    ).all()
    all_employees = Employee.query.filter(
        Employee.status == "active"
    ).all()

    # Filter out administrators from performance evaluations
    active_eval_employees = [e for e in all_employees if not _is_admin_employee(e)]

    dept_target_map = {
        d.id: int(d.monthly_task_target)
        for d in all_departments
        if getattr(d, "monthly_task_target", None) and int(d.monthly_task_target) > 0
    }

    # Pre-parse employee department memberships & effective period targets
    emp_dept_map = {}
    emp_monthly_target_map = {}
    for emp in active_eval_employees:
        depts = set()
        if emp.department_id:
            depts.add(emp.department_id)
        for d in _safe_json_list(emp.department_ids):
            if d:
                depts.add(d)
        emp_dept_map[emp.id] = depts
        emp_monthly_target_map[emp.id] = _effective_emp_monthly_target(emp, dept_target_map, default_monthly_target)

    # Pre-parse task assignees
    task_assignees = {}
    for t in all_tasks:
        task_assignees[t.id] = _safe_json_list(t.assigned_to_ids)

    # 1. Company Performance (target = sum of active evaluated employees' period targets)
    company_monthly_target = sum(emp_monthly_target_map.values()) if active_eval_employees else default_monthly_target
    company_period_target = company_monthly_target * period_months
    company_perf = calculate_weighted_performance(all_tasks, target_tasks=company_period_target)

    # 2. Department Rankings
    department_rankings = []
    for dept in all_departments:
        dept_emps = [
            e for e in active_eval_employees
            if dept.id in emp_dept_map.get(e.id, set()) or (dept.manager_id and dept.manager_id == e.id)
        ]
        dept_emp_id_set = set().union(*[_person_ids(e) for e in dept_emps]) if dept_emps else set()

        dept_tasks = [
            t for t in all_tasks
            if t.department_id == dept.id or any(aid in dept_emp_id_set for aid in task_assignees.get(t.id, []))
        ]

        dept_per_staff_monthly = dept_target_map.get(dept.id, default_monthly_target)
        dept_monthly_total = (
            sum(emp_monthly_target_map.get(e.id, dept_per_staff_monthly) for e in dept_emps)
            if dept_emps
            else dept_per_staff_monthly
        )
        dept_period_target = dept_monthly_total * period_months

        dept_perf = calculate_weighted_performance(dept_tasks, target_tasks=dept_period_target)
        department_rankings.append({
            "dept": dept.to_dict(),
            "empCount": len(dept_emps),
            "monthly_target_per_staff": dept_per_staff_monthly,
            "period_target": dept_period_target,
            "perf": dept_perf,
        })

    # Sort departments by score descending, then completed tasks
    department_rankings.sort(key=lambda x: (x["perf"]["score"], x["perf"]["completed"]), reverse=True)

    # 3. Individual Employee Performances
    employee_perfs = {}
    all_perfs = []
    for emp in active_eval_employees:
        emp_tasks = [
            t for t in all_tasks
            if _person_ids(emp) & set(task_assignees.get(t.id, []))
        ]
        emp_period_target = emp_monthly_target_map[emp.id] * period_months
        emp_perf = calculate_weighted_performance(emp_tasks, target_tasks=emp_period_target)
        emp_perf["monthly_target"] = emp_monthly_target_map[emp.id]
        emp_perf["monthlyTarget"] = emp_monthly_target_map[emp.id]
        employee_perfs[emp.id] = emp_perf
        all_perfs.append({
            "employee": emp.to_dict(),
            "perf": emp_perf,
        })

    # 4. Top Performers (across evaluated staff)
    top_performers = [
        p for p in all_perfs
        if p["perf"]["completed"] > 0 or p["perf"]["assigned"] > 0 or p["perf"]["score"] > 0
    ]
    top_performers.sort(
        key=lambda x: (x["perf"]["score"], x["perf"]["completed"], x["perf"]["on_time"]),
        reverse=True,
    )
    top_performers = top_performers[:5]

    # 5. Needs Attention / Improvement (below 60 marks)
    needs_attention = [
        p for p in all_perfs
        if p["perf"]["score"] < 60
    ]
    needs_attention.sort(key=lambda x: (x["perf"]["score"], -x["perf"]["overdue"]))

    # Average score across evaluated employees
    avg_score = round(sum(p["perf"]["score"] for p in all_perfs) / len(all_perfs)) if all_perfs else 0

    return {
        "period": {
            "type": norm_period,
            "label": period_label,
            "start": period_start.isoformat() if period_start else None,
            "end": period_end.isoformat() if period_end else None,
            "months": period_months,
        },
        "target_config": {
            "default_monthly_target": default_monthly_target,
            "company_period_target": company_period_target,
        },
        "company_perf": company_perf,
        "department_rankings": department_rankings,
        "employee_perfs": employee_perfs,
        "all_perfs": all_perfs,
        "top_performers": top_performers,
        "needs_attention": needs_attention,
        "avg_score": avg_score,
    }
