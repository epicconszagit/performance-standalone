import React, { useState, useEffect, useCallback } from "react";
import { useOutletContext } from "react-router-dom";
import { TrendingUp, Award, Users, Building2, Download, FileText, BarChart3, Target } from "lucide-react";
import { Task, Employee, Department, PerformanceReport, Notification, PerformanceOverview } from "@/api/entities";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import StatCard from "@/components/StatCard";
import { RoleBadge } from "@/components/Badges";
import TaskTargetModal from "@/components/tasks/TaskTargetModal";
import {
  calculatePerformance,
  filterTasksByPeriod,
  getClassificationColor,
  formatDate,
  isAdministratorRole,
  isExecutiveSuperAdminOrCEO,
  DEFAULT_MONTHLY_TASK_TARGET,
} from "@/lib/performance";
import { exportPerformancePDF, exportCSV } from "@/lib/exportReport";
import { useToast } from "@/components/ui/use-toast";
import { cn } from "@/lib/utils";

const PERIOD_TO_API = {
  Monthly: "monthly",
  Quarterly: "quarterly",
  Annual: "annual",
  "All Time": "all",
};

const getCurrentMonthValue = () => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
};

export default function Performance() {
  const { user, employee, role } = useOutletContext();
  const { toast } = useToast();
  const [tasks, setTasks] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [reports, setReports] = useState([]);
  const [overview, setOverview] = useState(null);
  const [loading, setLoading] = useState(true);
  const [selectedEmployee, setSelectedEmployee] = useState(null);
  const [period, setPeriod] = useState("Monthly");
  const [selectedMonth, setSelectedMonth] = useState(getCurrentMonthValue);
  const [targetModalOpen, setTargetModalOpen] = useState(false);

  const isExec = isExecutiveSuperAdminOrCEO(user, employee, role);
  const isAdmin =
    ["Super Administrator", "Chief Executive Officer", "Administrator", "Director of Operations", "Department Manager"].includes(role) ||
    isExec;

  // Exclude administrators who oversee operations rather than receiving performance task assignments
  const perfEmployees = employees.filter((e) => !isAdministratorRole(e) && e.status === "active");
  const scopedEmployees = (role === "Department Manager" && employee)
    ? perfEmployees.filter((e) => e.department_id === employee.department_id || (Array.isArray(e.department_ids) && e.department_ids.includes(employee.department_id)))
    : perfEmployees;

  const loadData = useCallback(async () => {
    try {
      const apiPeriod = PERIOD_TO_API[period] || "monthly";
      const overviewParams = { period: apiPeriod };
      if (apiPeriod === "monthly" && selectedMonth) {
        overviewParams.month = selectedMonth;
      }

      const [allTasks, emps, depts, reps, perfOverview] = await Promise.all([
        Task.list("-created_date", 500).catch(() => []),
        Employee.list("-created_date", 300).catch(() => []),
        Department.list("-created_date", 100).catch(() => []),
        PerformanceReport.list("-generated_date", 200).catch(() => []),
        PerformanceOverview.get(overviewParams).catch(() => null),
      ]);

      const validEmps = (emps || []).filter((e) => !isAdministratorRole(e) && e.status === "active");
      const initialScoped = (role === "Department Manager" && employee)
        ? validEmps.filter((e) => e.department_id === employee.department_id || (Array.isArray(e.department_ids) && e.department_ids.includes(employee.department_id)))
        : validEmps;

      setTasks((allTasks || []).filter((t) => !t.deleted));
      setEmployees(emps || []);
      setDepartments(depts || []);
      setOverview(perfOverview);
      setReports((reps || []).filter((r) => {
        const empMatch = (emps || []).find((e) => e.id === r.employee_id);
        return !empMatch || !isAdministratorRole(empMatch);
      }));

      setSelectedEmployee((prev) => {
        if (prev) {
          const refreshed = (emps || []).find((e) => e.id === prev.id);
          if (refreshed) return refreshed;
        }
        if (employee && !isAdministratorRole(employee)) return employee;
        if (initialScoped?.length > 0) return initialScoped[0];
        if (validEmps?.length > 0) return validEmps[0];
        return null;
      });
    } catch (e) {
      toast({ title: "Error", description: "Failed to load performance data", variant: "destructive" });
    } finally {
      setLoading(false);
    }
  }, [employee, role, period, selectedMonth]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const defaultMonthlyTarget = overview?.target_config?.default_monthly_target || DEFAULT_MONTHLY_TASK_TARGET;
  const periodLabel = overview?.period?.label || `${period}`;
  const periodMonths = overview?.period?.months || (period === "Annual" ? 12 : period === "Quarterly" ? 3 : 1);
  const apiPeriodKey = PERIOD_TO_API[period] || "monthly";
  const periodFilteredTasks = filterTasksByPeriod(tasks, apiPeriodKey, selectedMonth);

  const getFallbackEmpTarget = (emp) => {
    const monthly = emp?.monthly_task_target || defaultMonthlyTarget;
    return monthly * periodMonths;
  };

  const empTasks = selectedEmployee
    ? periodFilteredTasks.filter((t) => (t.assigned_to_ids || []).includes(selectedEmployee.id))
    : [];
  const fallbackPerf = calculatePerformance(empTasks, getFallbackEmpTarget(selectedEmployee));
  const perf = (selectedEmployee && overview?.employee_perfs?.[selectedEmployee.id])
    ? overview.employee_perfs[selectedEmployee.id]
    : fallbackPerf;

  const allPerfs = scopedEmployees.map((emp) => {
    const backendPerf = overview?.employee_perfs?.[emp.id];
    if (backendPerf) {
      return { employee: emp, perf: backendPerf };
    }
    const eTasks = periodFilteredTasks.filter((t) => (t.assigned_to_ids || []).includes(emp.id));
    return { employee: emp, perf: calculatePerformance(eTasks, getFallbackEmpTarget(emp)) };
  });

  const topPerformers = (role === "Department Manager" || !overview?.top_performers)
    ? [...allPerfs]
        .filter((p) => p.perf.completed > 0 || p.perf.assigned > 0 || p.perf.score > 0)
        .sort((a, b) => (b.perf.score - a.perf.score) || (b.perf.completed - a.perf.completed))
        .slice(0, 5)
    : overview.top_performers;

  const needsAttention = (role === "Department Manager" || !overview?.needs_attention)
    ? [...allPerfs]
        .filter((p) => p.perf.score < 60)
        .sort((a, b) => a.perf.score - b.perf.score)
    : overview.needs_attention;

  const companyTarget = overview?.target_config?.company_period_target || (Math.max(1, perfEmployees.length) * defaultMonthlyTarget * periodMonths);
  const companyPerf = overview?.company_perf || calculatePerformance(periodFilteredTasks, companyTarget);

  const deptPerfs = (overview?.department_rankings && overview.department_rankings.length > 0)
    ? overview.department_rankings
    : departments.map((dept) => {
        const deptEmps = employees.filter((e) =>
          (e.department_id === dept.id ||
           (Array.isArray(e.department_ids) && e.department_ids.includes(dept.id)) ||
           (dept.manager_id && dept.manager_id === e.id)
          ) && e.status === "active" && !isAdministratorRole(e)
        );
        const deptTasks = periodFilteredTasks.filter((t) =>
          t.department_id === dept.id ||
          deptEmps.some((e) => (t.assigned_to_ids || []).includes(e.id))
        );
        const deptTarget = (deptEmps.length > 0
          ? deptEmps.reduce((sum, e) => sum + (e.monthly_task_target || dept.monthly_task_target || defaultMonthlyTarget), 0)
          : (dept.monthly_task_target || defaultMonthlyTarget)) * periodMonths;
        return { dept, perf: calculatePerformance(deptTasks, deptTarget), empCount: deptEmps.length, period_target: deptTarget };
      }).sort((a, b) => (b.perf.score - a.perf.score) || (b.perf.completed - a.perf.completed));

  const generateReport = async () => {
    if (!selectedEmployee) return;
    if (isAdministratorRole(selectedEmployee)) {
      toast({ title: "Blocked", description: "Performance reports cannot be generated for Administrators.", variant: "destructive" });
      return;
    }
    const now = new Date();
    const label = `${period} - ${periodLabel}`;
    try {
      const data = {
        employee_id: selectedEmployee.id,
        employee_name: selectedEmployee.full_name,
        department_name: selectedEmployee.department_name || "",
        period_type: period,
        period_label: label,
        tasks_assigned: perf.assigned,
        tasks_completed: perf.completed,
        task_target: perf.targetTasks || defaultMonthlyTarget,
        tasks_on_time: perf.onTime,
        tasks_late: perf.late,
        pending_tasks: perf.pending,
        overdue_tasks: perf.overdue,
        productivity_pct: perf.targetAchievementPct ?? perf.productivity,
        avg_completion_days: 0,
        score: perf.score,
        classification: perf.classification,
        trend: "Stable",
        generated_date: now.toISOString(),
      };
      const created = await PerformanceReport.create(data);
      if (selectedEmployee.user_id) {
        await Notification.create({
          user_id: selectedEmployee.user_id,
          employee_id: selectedEmployee.id,
          title: "Performance Report Available",
          message: `Your ${period} (${periodLabel}) performance report is now available. Score: ${perf.score}/100 (${perf.completed}/${perf.targetTasks || defaultMonthlyTarget} target tasks) — ${perf.classification}`,
          type: "performance_report",
          read: false,
          related_id: created.id,
          link: "/performance",
        });
      }
      toast({ title: "Generated", description: `${period} report generated for ${selectedEmployee.full_name}` });
      loadData();
    } catch (e) {
      toast({ title: "Error", description: "Failed to generate report", variant: "destructive" });
    }
  };

  const handleExportPDF = () => {
    if (!selectedEmployee) return;
    exportPerformancePDF({ employee: selectedEmployee, perf, period, label: periodLabel });
  };

  const handleExportReportCSV = () => {
    if (!selectedEmployee) return;
    exportCSV(`Performance_${selectedEmployee.full_name.replace(/\s+/g, "_")}.csv`, [{
      name: selectedEmployee.full_name,
      department: selectedEmployee.department_name || "",
      period: `${period} (${periodLabel})`,
      score: perf.score,
      classification: perf.classification,
      task_target: perf.targetTasks || defaultMonthlyTarget,
      target_achievement: `${perf.targetAchievementPct ?? perf.productivity}%`,
      on_time_rate: `${perf.onTimeRate}%`,
      assigned: perf.assigned,
      completed: perf.completed,
      on_time: perf.onTime,
      late: perf.late,
      pending: perf.pending,
      overdue: perf.overdue,
    }], [
      { label: "Employee", key: "name" }, { label: "Department", key: "department" },
      { label: "Period", key: "period" }, { label: "Score (/100)", key: "score" },
      { label: "Classification", key: "classification" }, { label: "Task Target", key: "task_target" },
      { label: "Target Achievement", key: "target_achievement" }, { label: "On-Time Rate", key: "on_time_rate" },
      { label: "Assigned", key: "assigned" }, { label: "Completed", key: "completed" },
      { label: "On Time", key: "on_time" }, { label: "Late", key: "late" },
      { label: "Pending", key: "pending" }, { label: "Overdue", key: "overdue" },
    ]);
  };

  const handleExportAllReportsCSV = () => {
    exportCSV("PerformanceReports.csv", reports.map((r) => ({
      name: r.employee_name,
      department: r.department_name || "",
      period: r.period_type,
      label: r.period_label || "",
      score: r.score,
      classification: r.classification,
      target: r.task_target || defaultMonthlyTarget,
      productivity: `${r.productivity_pct}%`,
      completed: r.tasks_completed,
      on_time: r.tasks_on_time,
      generated: r.generated_date ? new Date(r.generated_date).toLocaleDateString() : "",
    })), [
      { label: "Employee", key: "name" }, { label: "Department", key: "department" },
      { label: "Period Type", key: "period" }, { label: "Period Label", key: "label" },
      { label: "Score", key: "score" }, { label: "Classification", key: "classification" },
      { label: "Target Tasks", key: "target" }, { label: "Target Achievement", key: "productivity" },
      { label: "Completed", key: "completed" }, { label: "On Time", key: "on_time" },
      { label: "Generated", key: "generated" },
    ]);
  };

  if (loading) {
    return <div className="flex items-center justify-center h-96"><div className="w-8 h-8 border-4 border-amber-400 border-t-transparent rounded-full animate-spin" /></div>;
  }

  return (
    <div className="space-y-6 pb-20">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-heading font-bold text-slate-900">Performance Management</h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">
            Target-benchmarked performance marks ({periodLabel} • Default target: {defaultMonthlyTarget} tasks/month)
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={period} onValueChange={setPeriod}>
            <SelectTrigger className="w-[120px] sm:w-[130px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="Monthly">Monthly</SelectItem>
              <SelectItem value="Quarterly">Quarterly</SelectItem>
              <SelectItem value="Annual">Annual</SelectItem>
              <SelectItem value="All Time">All Time</SelectItem>
            </SelectContent>
          </Select>

          {period === "Monthly" && (
            <Input
              type="month"
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="w-[150px] h-9 text-xs sm:text-sm bg-white"
              title="Select month"
            />
          )}

          {isAdmin && (
            <>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setTargetModalOpen(true)}
                className="text-xs h-9"
              >
                <Target className="w-3.5 h-3.5 mr-1.5" /> Set Task Targets
              </Button>
              <Button onClick={generateReport} className="bg-slate-800 hover:bg-slate-900 text-xs sm:text-sm shadow-xs h-9">
                <FileText className="w-4 h-4 mr-1" /> Generate Report
              </Button>
              <Button onClick={handleExportPDF} variant="outline" size="sm" disabled={!selectedEmployee} className="text-xs h-9">
                <Download className="w-3.5 h-3.5 mr-1" /> PDF
              </Button>
              <Button onClick={handleExportReportCSV} variant="outline" size="sm" disabled={!selectedEmployee} className="text-xs h-9">
                <Download className="w-3.5 h-3.5 mr-1" /> Excel
              </Button>
            </>
          )}
        </div>
      </div>

      {isAdmin && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <StatCard icon={Users} label="Evaluated Staff" value={perfEmployees.length} accent="navy" />
          <StatCard icon={Target} label={`Period Target (${periodLabel})`} value={`${companyPerf.completed}/${companyPerf.targetTasks || companyTarget}`} accent="blue" />
          <StatCard icon={TrendingUp} label="Target Achievement" value={`${companyPerf.targetAchievementPct ?? companyPerf.productivity}%`} accent="emerald" />
          <StatCard icon={Award} label="Avg Staff Marks" value={`${allPerfs.length > 0 ? Math.round(allPerfs.reduce((s, p) => s + p.perf.score, 0) / allPerfs.length) : 0}/100`} accent="gold" />
        </div>
      )}

      {/* Employee selector (admin) */}
      {isAdmin && (
        <div className="bg-white rounded-xl border border-slate-200 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex-1 max-w-md">
            <label className="text-xs font-semibold text-slate-500 uppercase mb-1.5 block">Select Employee</label>
            <Select value={selectedEmployee?.id || ""} onValueChange={(v) => setSelectedEmployee(employees.find((e) => e.id === v))}>
              <SelectTrigger className="w-full"><SelectValue placeholder="Choose employee..." /></SelectTrigger>
              <SelectContent>
                {scopedEmployees.filter((e) => e.status === "active").map((emp) => (
                  <SelectItem key={emp.id} value={emp.id}>{emp.full_name} — {emp.department_name || emp.role}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="text-xs text-slate-500">
            Showing marks for <strong className="text-slate-900">{periodLabel}</strong>
          </div>
        </div>
      )}

      {/* Individual performance dashboard */}
      {selectedEmployee && (
        <div className="bg-white rounded-xl border border-slate-200 p-6">
          <div className="flex flex-wrap items-center gap-4 mb-6">
            <div className="w-14 h-14 rounded-full bg-gradient-to-br from-slate-700 to-slate-900 flex items-center justify-center text-lg font-bold text-white shrink-0">
              {selectedEmployee.full_name?.split(" ").map((w) => w[0]).slice(0, 2).join("")}
            </div>
            <div className="flex-1 min-w-0">
              <h2 className="font-heading font-bold text-xl text-slate-900">{selectedEmployee.full_name}</h2>
              <p className="text-sm text-slate-500">
                {selectedEmployee.position || selectedEmployee.role}
                {selectedEmployee.department_name && ` • ${selectedEmployee.department_name}`}
                {" • "}
                Target: <strong className="text-slate-800">{perf.targetTasks || defaultMonthlyTarget} tasks</strong> ({periodLabel})
              </p>
            </div>
            <RoleBadge role={selectedEmployee.role} />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Score gauge */}
            <div className="flex flex-col items-center justify-center p-6 bg-slate-50 rounded-xl">
              <div className="relative inline-flex items-center justify-center">
                <svg className="w-36 h-36 -rotate-90" viewBox="0 0 120 120">
                  <circle cx="60" cy="60" r="52" fill="none" stroke="#e2e8f0" strokeWidth="10" />
                  <circle cx="60" cy="60" r="52" fill="none" stroke="currentColor"
                    className={cn(perf.score >= 80 ? "text-emerald-500" : perf.score >= 70 ? "text-blue-500" : perf.score >= 60 ? "text-amber-500" : "text-red-500")}
                    strokeWidth="10" strokeLinecap="round"
                    strokeDasharray={`${2 * Math.PI * 52}`}
                    strokeDashoffset={`${2 * Math.PI * 52 * (1 - perf.score / 100)}`}
                  />
                </svg>
                <div className="absolute text-center">
                  <p className="text-4xl font-bold text-slate-900">{perf.score}</p>
                  <p className="text-xs text-slate-400 uppercase">/ 100 marks</p>
                </div>
              </div>
              <span className={cn("mt-3 px-3 py-1 rounded-full text-sm font-semibold border", getClassificationColor(perf.classification))}>
                {perf.classification}
              </span>
              <p className="text-xs text-slate-500 mt-2">
                {perf.completed} of {perf.targetTasks || defaultMonthlyTarget} target tasks ({perf.targetAchievementPct ?? perf.productivity}%)
              </p>
            </div>

            {/* Metrics grid */}
            <div className="lg:col-span-2 grid grid-cols-2 sm:grid-cols-3 gap-3">
              {[
                { label: "Task Target", value: `${perf.targetTasks || defaultMonthlyTarget} tasks`, color: "text-slate-900" },
                { label: "Completed vs Target", value: `${perf.completed} / ${perf.targetTasks || defaultMonthlyTarget}`, color: "text-emerald-600" },
                { label: "Target Achievement", value: `${perf.targetAchievementPct ?? perf.productivity}%`, color: "text-slate-900" },
                { label: "Tasks Assigned", value: perf.assigned, color: "text-slate-700" },
                { label: "On Time", value: perf.onTime, color: "text-blue-600" },
                { label: "Completed Late", value: perf.late, color: "text-orange-600" },
                { label: "Pending", value: perf.pending, color: "text-slate-600" },
                { label: "Overdue", value: perf.overdue, color: "text-red-500" },
                { label: "On-Time Rate", value: `${perf.onTimeRate}%`, color: "text-emerald-600" },
              ].map((m) => (
                <div key={m.label} className="p-3 rounded-lg bg-slate-50">
                  <p className={cn("text-2xl font-bold", m.color)}>{m.value}</p>
                  <p className="text-xs text-slate-500 mt-0.5">{m.label}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Target-Benchmarked Formula Breakdown */}
          <div className="mt-6 pt-6 border-t border-slate-100 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Target-Based Marks Breakdown (100 Marks)</h3>
                <p className="text-xs text-slate-500">
                  Marks are measured against the target of {perf.targetTasks || defaultMonthlyTarget} task(s) for {periodLabel}. Task complexity weights: Low (1), Medium (2), High (3), Urgent (5).
                </p>
              </div>
              <div className="text-xs text-slate-600 bg-slate-100 px-3 py-1 rounded-lg">
                Workload Weight: <strong className="text-slate-900">{perf.completedWeight || 0} / {perf.assignedWeight || 0} pts</strong>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200">
                <div className="flex justify-between text-xs mb-1">
                  <span className="font-semibold text-slate-700">1. Target Achievement (50%)</span>
                  <span className="font-bold text-emerald-600">{perf.completionScore || 0} / 50</span>
                </div>
                <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                  <div className="h-full bg-emerald-500 rounded-full" style={{ width: `${Math.min(100, ((perf.completionScore || 0) / 50) * 100)}%` }} />
                </div>
                <p className="text-[11px] text-slate-500 mt-1.5">
                  {perf.completed} completed out of {perf.targetTasks || defaultMonthlyTarget} target tasks.
                </p>
              </div>

              <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200">
                <div className="flex justify-between text-xs mb-1">
                  <span className="font-semibold text-slate-700">2. On-Time Delivery (30%)</span>
                  <span className="font-bold text-blue-600">{perf.onTimeScore || 0} / 30</span>
                </div>
                <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                  <div className="h-full bg-blue-500 rounded-full" style={{ width: `${Math.min(100, ((perf.onTimeScore || 0) / 30) * 100)}%` }} />
                </div>
                <p className="text-[11px] text-slate-500 mt-1.5">
                  On-time completion rate ({perf.onTimeRate}%) scaled proportionally toward the target.
                </p>
              </div>

              <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200">
                <div className="flex justify-between text-xs mb-1">
                  <span className="font-semibold text-slate-700">3. Workload Completion (20%)</span>
                  <span className="font-bold text-amber-600">{perf.productivityScore || 0} / 20</span>
                </div>
                <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                  <div className="h-full bg-amber-500 rounded-full" style={{ width: `${Math.min(100, ((perf.productivityScore || 0) / 20) * 100)}%` }} />
                </div>
                <p className="text-[11px] text-slate-500 mt-1.5">
                  Weighted completion of all assigned tasks benchmarked against target volume.
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Department rankings — visible to all staff */}
      <div className="bg-white rounded-xl border border-slate-200 p-5">
        <h2 className="font-heading font-bold text-lg text-slate-900 mb-4 flex items-center gap-2">
          <BarChart3 className="w-5 h-5 text-amber-500" /> Department Rankings ({periodLabel})
        </h2>
        {deptPerfs.length === 0 ? (
          <p className="text-sm text-slate-400 py-4 text-center">No department data</p>
        ) : (
          <div className="space-y-2">
            {deptPerfs.map((dp, i) => (
              <div key={dp.dept.id} className="flex items-center gap-3 p-3 rounded-lg bg-slate-50">
                <span className={cn("w-7 h-7 rounded-lg flex items-center justify-center text-xs font-bold text-white shrink-0",
                  i === 0 ? "bg-amber-500" : i === 1 ? "bg-slate-400" : i === 2 ? "bg-amber-700" : "bg-slate-300")}>{i + 1}</span>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-slate-800">{dp.dept.name}</p>
                  <p className="text-xs text-slate-500">
                    {dp.empCount} staff • {dp.perf.completed}/{dp.perf.targetTasks || dp.period_target || defaultMonthlyTarget} target tasks ({dp.perf.assigned} assigned)
                  </p>
                </div>
                <div className="w-32 hidden sm:block">
                  <div className="h-2 bg-slate-200 rounded-full overflow-hidden">
                    <div className={cn("h-full rounded-full", dp.perf.score >= 80 ? "bg-emerald-500" : dp.perf.score >= 70 ? "bg-blue-500" : dp.perf.score >= 60 ? "bg-amber-500" : "bg-red-500")} style={{ width: `${dp.perf.score}%` }} />
                  </div>
                </div>
                <span className={cn("text-sm font-bold", dp.perf.score >= 80 ? "text-emerald-600" : dp.perf.score >= 70 ? "text-blue-600" : dp.perf.score >= 60 ? "text-amber-600" : "text-red-500")}>{dp.perf.score}</span>
                <span className={cn("text-xs px-2 py-0.5 rounded-full font-medium border", getClassificationColor(dp.perf.classification))}>{dp.perf.classification}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Admin-only analytics */}
      {isAdmin && (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Top performers */}
            <div className="bg-white rounded-xl border border-slate-200 p-5">
              <h2 className="font-heading font-bold text-lg text-slate-900 mb-4 flex items-center gap-2">
                <Award className="w-5 h-5 text-amber-500" /> Top Performers
              </h2>
              {topPerformers.length === 0 ? (
                <p className="text-sm text-slate-400 py-4 text-center">No task activity in {periodLabel} yet</p>
              ) : (
                <div className="space-y-2">
                  {topPerformers.map((p, i) => (
                    <div key={p.employee.id} className="flex items-center gap-3 p-2 rounded-lg hover:bg-slate-50">
                      <span className={cn("w-7 h-7 rounded-lg flex items-center justify-center text-xs font-bold text-white", i === 0 ? "bg-amber-500" : i === 1 ? "bg-slate-400" : i === 2 ? "bg-amber-700" : "bg-slate-300")}>{i + 1}</span>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium text-slate-800 truncate">{p.employee.full_name}</p>
                        <p className="text-xs text-slate-500">
                          {p.employee.department_name || p.employee.role} • {p.perf.completed}/{p.perf.targetTasks || defaultMonthlyTarget} target tasks
                        </p>
                      </div>
                      <span className="text-sm font-bold text-slate-900">{p.perf.score}</span>
                      <span className={cn("text-xs px-2 py-0.5 rounded-full font-medium border", getClassificationColor(p.perf.classification))}>{p.perf.classification}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Needs attention */}
            <div className="bg-white rounded-xl border border-slate-200 p-5">
              <h2 className="font-heading font-bold text-lg text-slate-900 mb-4 flex items-center gap-2">
                <TrendingUp className="w-5 h-5 text-red-500" /> Below Target (&lt;60 Marks)
              </h2>
              {needsAttention.length === 0 ? (
                <p className="text-sm text-slate-400 py-4 text-center">All staff meeting targets</p>
              ) : (
                <div className="space-y-2">
                  {needsAttention.slice(0, 6).map((p) => (
                    <div key={p.employee.id} className="flex items-center gap-3 p-2 rounded-lg hover:bg-slate-50">
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium text-slate-800 truncate">{p.employee.full_name}</p>
                        <p className="text-xs text-slate-500">
                          {p.perf.completed}/{p.perf.targetTasks || defaultMonthlyTarget} target tasks • {p.perf.overdue} overdue
                        </p>
                      </div>
                      <span className="text-sm font-bold text-red-500">{p.perf.score}</span>
                      <span className="text-xs px-2 py-0.5 rounded-full font-medium border bg-red-50 text-red-600 border-red-200">{p.perf.classification}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Recent reports */}
          {reports.length > 0 && (
            <div className="bg-white rounded-xl border border-slate-200 p-5">
              <div className="flex items-center justify-between mb-4">
                <h2 className="font-heading font-bold text-lg text-slate-900">Generated Reports</h2>
                <Button onClick={handleExportAllReportsCSV} variant="outline" size="sm">
                  <Download className="w-4 h-4 mr-1" /> Export CSV
                </Button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead>
                    <tr className="border-b border-slate-200">
                      <th className="text-left text-xs font-semibold text-slate-500 uppercase px-3 py-2">Employee</th>
                      <th className="text-left text-xs font-semibold text-slate-500 uppercase px-3 py-2">Period</th>
                      <th className="text-left text-xs font-semibold text-slate-500 uppercase px-3 py-2">Completed / Target</th>
                      <th className="text-left text-xs font-semibold text-slate-500 uppercase px-3 py-2">Marks</th>
                      <th className="text-left text-xs font-semibold text-slate-500 uppercase px-3 py-2">Classification</th>
                      <th className="text-left text-xs font-semibold text-slate-500 uppercase px-3 py-2 hidden sm:table-cell">Generated</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {reports.slice(0, 10).map((r) => (
                      <tr key={r.id} className="hover:bg-slate-50">
                        <td className="px-3 py-2 text-sm text-slate-800">{r.employee_name}</td>
                        <td className="px-3 py-2 text-sm text-slate-500">{r.period_label || r.period_type}</td>
                        <td className="px-3 py-2 text-sm text-slate-700">{r.tasks_completed} / {r.task_target || defaultMonthlyTarget}</td>
                        <td className="px-3 py-2 text-sm font-bold text-slate-900">{r.score}</td>
                        <td className="px-3 py-2"><span className={cn("text-xs px-2 py-0.5 rounded-full font-medium border", getClassificationColor(r.classification))}>{r.classification}</span></td>
                        <td className="px-3 py-2 text-xs text-slate-400 hidden sm:table-cell">{formatDate(r.generated_date)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {/* Task Target Settings Modal */}
      <TaskTargetModal
        open={targetModalOpen}
        onOpenChange={setTargetModalOpen}
        onSaved={() => loadData()}
      />
    </div>
  );
}
