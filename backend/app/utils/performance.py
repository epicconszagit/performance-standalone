from datetime import datetime

PRIORITY_WEIGHTS = {
    "Low": 1,
    "Medium": 2,
    "High": 3,
    "Urgent": 5,
}

DEFAULT_MONTHLY_TASK_TARGET = 6


def get_task_weight(task):
    """Returns the numeric weight of a task based on its weight or priority."""
    if hasattr(task, "weight") and task.weight:
        try:
            return int(task.weight)
        except (ValueError, TypeError):
            pass
    priority = getattr(task, "priority", None) or "Medium"
    return PRIORITY_WEIGHTS.get(priority, 2)


def is_task_overdue(task):
    """Checks whether a task is overdue."""
    if not task:
        return False
    status = getattr(task, "status", None)
    archived = getattr(task, "archived", False)
    if archived or status in ("Completed", "Archived"):
        return False
    deadline = getattr(task, "deadline", None)
    if not deadline:
        return False
    if isinstance(deadline, str):
        try:
            deadline = datetime.fromisoformat(deadline.replace("Z", "+00:00"))
        except Exception:
            return False
    now = datetime.utcnow()
    if hasattr(deadline, "tzinfo") and deadline.tzinfo is not None:
        deadline = deadline.replace(tzinfo=None)
    return deadline < now


def calculate_weighted_performance(tasks, target_tasks=None):
    """Calculates target-benchmarked performance metrics for a collection of tasks.

    When target_tasks > 0 (e.g. 6 tasks/month):
    - Target Achievement (50 marks): min(1, completed / target_tasks) * 50
    - On-Time Delivery (30 marks): (on_time_weight / completed_weight) * min(1, completed / target_tasks) * 30
    - Workload Completion (20 marks): (completed_weight / assigned_weight) * min(1, assigned / target_tasks) * 20
    - Final Score: 0 to 100 marks

    This prevents a single completed task from earning 100/100 when the monthly target is e.g. 6 tasks,
    while still rewarding priority complexity weight and on-time delivery.

    When target_tasks is None or <= 0 (fallback when no target is configured):
    - Weighted Completion (50 marks) + On-Time Rate (30 marks) + Productivity (20 marks).
    """
    valid_tasks = [t for t in tasks if not getattr(t, "deleted", False)]
    total_count = len(valid_tasks)

    assigned_weight = sum(get_task_weight(t) for t in valid_tasks)

    completed_tasks = [t for t in valid_tasks if getattr(t, "status", None) == "Completed"]
    completed_count = len(completed_tasks)
    completed_weight = sum(get_task_weight(t) for t in completed_tasks)

    on_time_tasks = [t for t in completed_tasks if getattr(t, "completed_on_time", False) is True]
    on_time_weight = sum(get_task_weight(t) for t in on_time_tasks)

    late_tasks = [t for t in completed_tasks if getattr(t, "completed_on_time", False) is False]
    late_weight = sum(get_task_weight(t) for t in late_tasks)

    pending_tasks = [t for t in valid_tasks if getattr(t, "status", None) in ("Pending", "In Progress", "Submitted")]
    overdue_tasks = [t for t in valid_tasks if is_task_overdue(t)]
    overdue_weight = sum(get_task_weight(t) for t in overdue_tasks)
    archived_tasks = [t for t in valid_tasks if getattr(t, "status", None) == "Archived" or getattr(t, "archived", False)]

    on_time_ratio = (on_time_weight / completed_weight) if completed_weight > 0 else 0.0
    on_time_rate = round(on_time_ratio * 100)
    assigned_completion_ratio = (completed_weight / assigned_weight) if assigned_weight > 0 else 0.0

    parsed_target = None
    if target_tasks is not None:
        try:
            t_int = int(target_tasks)
            if t_int > 0:
                parsed_target = t_int
        except (ValueError, TypeError):
            parsed_target = None

    if parsed_target and parsed_target > 0:
        target_ratio = min(1.0, completed_count / float(parsed_target))
        assigned_vs_target_ratio = min(1.0, total_count / float(parsed_target))
        target_achievement_pct = round((completed_count / float(parsed_target)) * 100)
        productivity_pct = min(100, target_achievement_pct)

        completion_score = target_ratio * 50.0
        on_time_score = on_time_ratio * target_ratio * 30.0
        productivity_score = assigned_completion_ratio * assigned_vs_target_ratio * 20.0
    else:
        target_achievement_pct = round(assigned_completion_ratio * 100) if assigned_weight > 0 else 0
        productivity_pct = round(assigned_completion_ratio * 100) if assigned_weight > 0 else 0

        completion_score = assigned_completion_ratio * 50.0
        on_time_score = on_time_ratio * 30.0
        productivity_score = min(productivity_pct, 100) * 0.20

    raw_score = completion_score + on_time_score + productivity_score
    score = max(0, min(100, round(raw_score)))

    if score >= 90:
        classification = "Outstanding"
    elif score >= 80:
        classification = "Excellent"
    elif score >= 70:
        classification = "Good"
    elif score >= 60:
        classification = "Satisfactory"
    else:
        classification = "Needs Improvement"

    return {
        "assigned": total_count,
        "assigned_weight": assigned_weight,
        "assignedWeight": assigned_weight,
        "completed": completed_count,
        "completed_weight": completed_weight,
        "completedWeight": completed_weight,
        "on_time": len(on_time_tasks),
        "onTime": len(on_time_tasks),
        "on_time_weight": on_time_weight,
        "onTimeWeight": on_time_weight,
        "late": len(late_tasks),
        "late_weight": late_weight,
        "lateWeight": late_weight,
        "pending": len(pending_tasks),
        "overdue": len(overdue_tasks),
        "overdue_weight": overdue_weight,
        "overdueWeight": overdue_weight,
        "archived": len(archived_tasks),
        "target_tasks": parsed_target or 0,
        "targetTasks": parsed_target or 0,
        "target_achievement_pct": target_achievement_pct,
        "targetAchievementPct": target_achievement_pct,
        "productivity": productivity_pct,
        "on_time_rate": on_time_rate,
        "onTimeRate": on_time_rate,
        "completion_score": round(completion_score, 1),
        "completionScore": round(completion_score, 1),
        "target_score": round(completion_score, 1),
        "targetScore": round(completion_score, 1),
        "on_time_score": round(on_time_score, 1),
        "onTimeScore": round(on_time_score, 1),
        "productivity_score": round(productivity_score, 1),
        "productivityScore": round(productivity_score, 1),
        "score": score,
        "classification": classification,
    }
