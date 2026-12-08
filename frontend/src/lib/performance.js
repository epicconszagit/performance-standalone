import { AuditLog, Notification } from "@/api/entities";

export function isOverdue(task) {
  if (!task) return false;
  if (task.archived || task.status === "Completed" || task.status === "Archived") return false;
  if (!task.deadline) return false;
  return new Date(task.deadline) < new Date();
}

export function getEffectiveStatus(task) {
  if (!task) return "Pending";
  if (task.archived || task.status === "Archived") return "Archived";
  if (isOverdue(task)) return "Overdue";
  return task.status;
}

export const PRIORITY_WEIGHTS = {
  "Low": 1,
  "Medium": 2,
  "High": 3,
  "Urgent": 5,
};

export function getTaskWeight(task) {
  if (task?.weight && !isNaN(Number(task.weight))) {
    return Number(task.weight);
  }
  return PRIORITY_WEIGHTS[task?.priority] || 2;
}

export const DEFAULT_MONTHLY_TASK_TARGET = 6;

export function filterTasksByPeriod(tasks, period = "monthly", monthStr = null) {
  const list = (tasks || []).filter((t) => !t.deleted);
  const p = (period || "monthly").toLowerCase();
  if (p === "all" || p === "all_time" || p === "all-time") return list;

  const now = new Date();
  let start;
  let end;

  if (p === "annual" || p === "yearly" || p === "year") {
    start = new Date(now.getFullYear(), 0, 1);
    end = new Date(now.getFullYear(), 11, 31, 23, 59, 59, 999);
  } else if (p === "quarterly" || p === "quarter") {
    const q = Math.floor(now.getMonth() / 3);
    start = new Date(now.getFullYear(), q * 3, 1);
    end = new Date(now.getFullYear(), q * 3 + 3, 0, 23, 59, 59, 999);
  } else {
    let year = now.getFullYear();
    let month = now.getMonth();
    if (monthStr) {
      const parts = String(monthStr).split("-");
      if (parts.length === 2) {
        const py = parseInt(parts[0], 10);
        const pm = parseInt(parts[1], 10) - 1;
        if (!isNaN(py) && !isNaN(pm) && pm >= 0 && pm <= 11) {
          year = py;
          month = pm;
        }
      }
    }
    start = new Date(year, month, 1);
    end = new Date(year, month + 1, 0, 23, 59, 59, 999);
  }

  return list.filter((t) => {
    const dates = [t.created_date, t.deadline, t.completed_date].filter(Boolean);
    if (dates.length === 0) return false;
    return dates.some((d) => {
      const dt = new Date(typeof d === "string" && !d.includes("T") ? `${d}T12:00:00` : d);
      return !isNaN(dt.getTime()) && dt >= start && dt <= end;
    });
  });
}

export function calculatePerformance(tasks, targetTasks = null) {
  const validTasks = (tasks || []).filter((t) => !t.deleted);
  const assigned = validTasks.length;
  const assignedWeight = validTasks.reduce((sum, t) => sum + getTaskWeight(t), 0);

  const completedTasks = validTasks.filter((t) => t.status === "Completed");
  const completed = completedTasks.length;
  const completedWeight = completedTasks.reduce((sum, t) => sum + getTaskWeight(t), 0);

  const onTimeTasks = completedTasks.filter((t) => t.completed_on_time === true);
  const onTime = onTimeTasks.length;
  const onTimeWeight = onTimeTasks.reduce((sum, t) => sum + getTaskWeight(t), 0);

  const lateTasks = completedTasks.filter((t) => t.completed_on_time === false);
  const late = lateTasks.length;
  const lateWeight = lateTasks.reduce((sum, t) => sum + getTaskWeight(t), 0);

  const pendingTasks = validTasks.filter(
    (t) => t.status === "Pending" || t.status === "In Progress" || t.status === "Submitted"
  );
  const pending = pendingTasks.length;

  const overdueTasks = validTasks.filter((t) => isOverdue(t));
  const overdue = overdueTasks.length;
  const overdueWeight = overdueTasks.reduce((sum, t) => sum + getTaskWeight(t), 0);

  const archived = validTasks.filter((t) => t.status === "Archived" || t.archived).length;

  const onTimeRatio = completedWeight > 0 ? onTimeWeight / completedWeight : 0;
  const onTimeRate = Math.round(onTimeRatio * 100);
  const assignedCompletionRatio = assignedWeight > 0 ? completedWeight / assignedWeight : 0;

  const parsedTarget =
    targetTasks !== null && targetTasks !== undefined && Number(targetTasks) > 0
      ? Math.round(Number(targetTasks))
      : 0;

  let completionScore = 0;
  let onTimeScore = 0;
  let productivityScore = 0;
  let targetAchievementPct = 0;
  let productivity = 0;

  if (parsedTarget > 0) {
    const targetRatio = Math.min(1, completed / parsedTarget);
    const assignedVsTargetRatio = Math.min(1, assigned / parsedTarget);
    targetAchievementPct = Math.round((completed / parsedTarget) * 100);
    productivity = Math.min(100, targetAchievementPct);

    // Target-Benchmarked Score Formula (100 Marks):
    // 50 marks: Target Achievement (completed tasks vs target)
    // 30 marks: On-Time Delivery (on-time rate scaled against target)
    // 20 marks: Assigned Workload Completion (weighted completion scaled against target)
    completionScore = targetRatio * 50;
    onTimeScore = onTimeRatio * targetRatio * 30;
    productivityScore = assignedCompletionRatio * assignedVsTargetRatio * 20;
  } else {
    targetAchievementPct = assignedWeight > 0 ? Math.round(assignedCompletionRatio * 100) : 0;
    productivity = targetAchievementPct;

    completionScore = assignedCompletionRatio * 50;
    onTimeScore = onTimeRatio * 30;
    productivityScore = Math.min(productivity, 100) * 0.2;
  }

  const score = Math.max(0, Math.min(100, Math.round(completionScore + onTimeScore + productivityScore)));

  const classification =
    score >= 90 ? "Outstanding" :
      score >= 80 ? "Excellent" :
        score >= 70 ? "Good" :
          score >= 60 ? "Satisfactory" : "Needs Improvement";

  return {
    assigned,
    assignedWeight,
    completed,
    completedWeight,
    onTime,
    onTimeWeight,
    late,
    lateWeight,
    pending,
    overdue,
    overdueWeight,
    archived,
    targetTasks: parsedTarget,
    target_tasks: parsedTarget,
    targetAchievementPct,
    target_achievement_pct: targetAchievementPct,
    productivity,
    onTimeRate,
    completionScore: Math.round(completionScore * 10) / 10,
    targetScore: Math.round(completionScore * 10) / 10,
    onTimeScore: Math.round(onTimeScore * 10) / 10,
    productivityScore: Math.round(productivityScore * 10) / 10,
    score,
    classification,
  };
}

export function getClassificationColor(classification) {
  const map = {
    "Outstanding": "text-emerald-600 bg-emerald-50 border-emerald-200",
    "Excellent": "text-green-600 bg-green-50 border-green-200",
    "Good": "text-blue-600 bg-blue-50 border-blue-200",
    "Satisfactory": "text-amber-600 bg-amber-50 border-amber-200",
    "Needs Improvement": "text-red-600 bg-red-50 border-red-200",
  };
  return map[classification] || "text-slate-600 bg-slate-50 border-slate-200";
}

export function getPriorityColor(priority) {
  const map = {
    "Urgent": "bg-red-100 text-red-700 border-red-200",
    "High": "bg-orange-100 text-orange-700 border-orange-200",
    "Medium": "bg-amber-100 text-amber-700 border-amber-200",
    "Low": "bg-slate-100 text-slate-600 border-slate-200",
  };
  return map[priority] || "bg-slate-100 text-slate-600 border-slate-200";
}

export function getStatusColor(status) {
  const map = {
    "Completed": "bg-emerald-100 text-emerald-700 border-emerald-200",
    "In Progress": "bg-blue-100 text-blue-700 border-blue-200",
    "Submitted": "bg-amber-100 text-amber-700 border-amber-200",
    "Pending": "bg-slate-100 text-slate-600 border-slate-200",
    "Overdue": "bg-red-100 text-red-700 border-red-200",
    "Archived": "bg-zinc-100 text-zinc-500 border-zinc-200",
  };
  return map[status] || "bg-slate-100 text-slate-600 border-slate-200";
}

export async function logAudit(action, entityType, entityId, entityName, performer, details = "") {
  try {
    await AuditLog.create({
      action,
      entity_type: entityType,
      entity_id: entityId || "",
      entity_name: entityName || "",
      performed_by_id: performer?.id || "",
      performed_by_name: performer?.name || "System",
      details,
      timestamp: new Date().toISOString(),
    });
  } catch (e) {
    // audit logging should not block operations
  }
}

export async function createNotification(userId, employeeId, title, message, type, relatedId = "", link = "") {
  try {
    await Notification.create({
      user_id: userId || "",
      employee_id: employeeId || "",
      title,
      message,
      type,
      read: false,
      related_id: relatedId,
      link,
    });
  } catch (e) {
    // non-blocking
  }
}

export function formatDate(dateStr) {
  if (!dateStr) return "—";
  const d = new Date(typeof dateStr === "string" && !dateStr.includes("T") ? `${dateStr}T12:00:00` : dateStr);
  return d.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
}

export function formatDateTime(dateStr) {
  if (!dateStr) return "—";
  const d = new Date(dateStr);
  return d.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" }) +
    " " + d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });
}

export function daysUntil(dateStr) {
  if (!dateStr) return null;
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  const target = new Date(dateStr);
  target.setHours(0, 0, 0, 0);
  return Math.round((target - now) / (1000 * 60 * 60 * 24));
}

export function isAdministratorRole(emp) {
  if (!emp) return false;
  const r = (emp.role || "").trim().toLowerCase();
  const name = (emp.full_name || "").trim().toLowerCase();
  const email = (emp.email || "").trim().toLowerCase();
  return (
    r === "super administrator" ||
    r === "administrator" ||
    r.includes("super admin") ||
    r === "admin" ||
    name === "super administrator" ||
    name === "administrator" ||
    email === "epiccons.za@gmail.com"
  );
}

export function isTaskRelatedToEmployee(task, employee, employeesList = []) {
  if (!employee) return false;

  const empId = employee.id;
  const userId = employee.user_id;
  const empDeptIds = [
    employee.department_id,
    ...(Array.isArray(employee.department_ids) ? employee.department_ids : [])
  ].filter(Boolean);

  const assigneeIds = Array.isArray(task.assigned_to_ids) ? task.assigned_to_ids : [];

  // 1. Directly assigned to this employee / user
  if (assigneeIds.includes(empId) || (userId && assigneeIds.includes(userId))) {
    return true;
  }

  // 2. Created or assigned by this employee / user
  if (task.assigned_by_id === empId || (userId && task.assigned_by_id === userId) || (userId && task.created_by_id === userId)) {
    return true;
  }

  // 3. Task explicitly belongs to employee's department
  if (task.department_id && empDeptIds.includes(task.department_id)) {
    return true;
  }

  // 4. Any assignee on the task belongs to employee's department
  if (empDeptIds.length > 0 && assigneeIds.length > 0) {
    const assigneeEmps = assigneeIds
      .map((id) => employeesList.find((e) => e.id === id))
      .filter(Boolean);

    if (assigneeEmps.some((a) => {
      if (a.department_id && empDeptIds.includes(a.department_id)) return true;
      if (Array.isArray(a.department_ids) && a.department_ids.some((d) => empDeptIds.includes(d))) return true;
      return false;
    })) {
      return true;
    }
  }

  return false;
}

export function isExecutiveSuperAdminOrCEO(user, employee, role) {
  if (user?.role === "admin") return true;
  const r = (role || employee?.role || "").trim().toLowerCase();
  if (
    r === "super administrator" ||
    r === "chief executive officer" ||
    r.includes("super admin") ||
    r.includes("ceo")
  ) {
    return true;
  }
  const pos = (employee?.position || "").trim().toLowerCase();
  if (
    pos.includes("chief executive officer") ||
    pos.includes("ceo") ||
    pos.includes("chief executive") ||
    pos.includes("managing director")
  ) {
    return true;
  }
  const email = (user?.email || employee?.email || "").trim().toLowerCase();
  if (
    email === "epiccons.za@gmail.com" ||
    email === "cmutovhe@epicnetworkgroup.com" ||
    email === "ceo.test@epicnetworkgroup.com"
  ) {
    return true;
  }
  return false;
}

export function isTaskManagerOfDepartment(task, employee, user, departments = []) {
  if (!task || (!employee && !user)) return false;
  const empId = employee?.id;
  const userId = user?.id;
  const taskDeptId = task?.department_id;

  if (taskDeptId && Array.isArray(departments)) {
    const dept = departments.find((d) => d.id === taskDeptId);
    if (dept?.manager_id && (dept.manager_id === empId || dept.manager_id === userId)) {
      return true;
    }
  }

  // Check if current employee has Department Manager role for this department
  const role = (employee?.role || user?.role || "").trim();
  const isDeptManagerRole = role === "Department Manager" || role.toLowerCase().includes("manager");
  if (isDeptManagerRole && taskDeptId) {
    if (employee?.department_id === taskDeptId) return true;
    if (Array.isArray(employee?.department_ids) && employee.department_ids.includes(taskDeptId)) return true;
  }

  return false;
}

export function isTaskAssigner(task, employee, user) {
  if (!task || (!employee && !user)) return false;
  const empId = employee?.id;
  const userId = user?.id;
  if (task.assigned_by_id && (task.assigned_by_id === empId || task.assigned_by_id === userId)) {
    return true;
  }
  if (task.created_by_id && (task.created_by_id === userId || task.created_by_id === empId)) {
    return true;
  }
  return false;
}

export function canManageTask(task, employee, user, role, departments = []) {
  if (!task) return false;
  if (isExecutiveSuperAdminOrCEO(user, employee, role)) return true;
  if (
    ["Super Administrator", "Administrator", "Director of Operations"].includes(role) ||
    user?.role === "admin"
  ) {
    return true;
  }
  if (isTaskAssigner(task, employee, user)) return true;
  if (isTaskManagerOfDepartment(task, employee, user, departments)) return true;
  return false;
}

export function canApproveTask(task, employee, user, role, departments = []) {
  if (!task) return false;
  // Assignees can NEVER approve their own tasks
  const isAssignee = (task.assigned_to_ids || []).some(
    (id) => (employee && id === employee.id) || (user && id === user.id)
  );
  if (isAssignee) return false;
  return canManageTask(task, employee, user, role, departments);
}

export function canEditTask(task, employee, user, role, departments = []) {
  return canManageTask(task, employee, user, role, departments);
}

export function canDeleteTask(task, employee, user, role, departments = []) {
  return canManageTask(task, employee, user, role, departments);
}

export function getTaskScope(task, employee, user, employeesList = []) {
  if (!task) return "other";
  const empId = employee?.id;
  const userId = user?.id;
  const assigneeIds = Array.isArray(task.assigned_to_ids) ? task.assigned_to_ids : [];

  // 1. Belonging directly to the user (Assigned to them)
  if ((empId && assigneeIds.includes(empId)) || (userId && assigneeIds.includes(userId))) {
    return "mine";
  }

  // 2. Belonging to user's department
  const empDeptIds = [
    employee?.department_id,
    ...(Array.isArray(employee?.department_ids) ? employee.department_ids : [])
  ].filter(Boolean);

  if (task.department_id && empDeptIds.includes(task.department_id)) {
    return "department";
  }

  if (empDeptIds.length > 0 && assigneeIds.length > 0 && Array.isArray(employeesList)) {
    const hasDeptAssignee = assigneeIds.some((aid) => {
      const a = employeesList.find((e) => e.id === aid);
      if (!a) return false;
      if (a.department_id && empDeptIds.includes(a.department_id)) return true;
      if (Array.isArray(a.department_ids) && a.department_ids.some((d) => empDeptIds.includes(d))) return true;
      return false;
    });
    if (hasDeptAssignee) {
      return "department";
    }
  }

  // 3. Other tasks (assigned to others in other departments)
  return "other";
}