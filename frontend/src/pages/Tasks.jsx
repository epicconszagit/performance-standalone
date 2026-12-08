import React, { useState, useEffect } from "react";
import { useOutletContext, useSearchParams, Link } from "react-router-dom";
import {
  CheckSquare, Plus, Pencil, Trash2, X, Search, Archive, Clock,
  AlertTriangle, CheckCircle2, ArchiveRestore, LayoutGrid, List,
  Eye, FileText, Send, Check, XCircle, Paperclip, ListTodo,
  PlayCircle, AlertCircle, MessageSquare, Building2, User, Users, Target
} from "lucide-react";
import { Task, Employee, Department, TaskFeedback, TaskTargets } from "@/api/entities";
import { SendEmail, UploadFile } from "@/api/integrations";
import KanbanBoard from "@/components/tasks/KanbanBoard";
import SubmitReportDialog from "@/components/tasks/SubmitReportDialog";
import TaskFeedbackDialog from "@/components/tasks/TaskFeedbackDialog";
import TaskDetailsDialog from "@/components/tasks/TaskDetailsDialog";
import TaskTargetModal from "@/components/tasks/TaskTargetModal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusBadge, PriorityBadge } from "@/components/Badges";
import {
  isOverdue,
  getEffectiveStatus,
  formatDate,
  formatDateTime,
  logAudit,
  createNotification,
  PRIORITY_WEIGHTS,
  isAdministratorRole,
  isTaskRelatedToEmployee,
  isExecutiveSuperAdminOrCEO,
  getTaskScope,
  canManageTask,
  canEditTask,
  canDeleteTask,
  canApproveTask,
  calculatePerformance,
  filterTasksByPeriod,
  DEFAULT_MONTHLY_TASK_TARGET,
} from "@/lib/performance";
import { useToast } from "@/components/ui/use-toast";
import { cn } from "@/lib/utils";

const STATUSES = ["Pending", "In Progress", "Submitted", "Completed", "Archived"];
const TABS = [
  { key: "all", label: "All", icon: CheckSquare },
  { key: "pending", label: "Pending", icon: Clock },
  { key: "in_progress", label: "In Progress", icon: PlayCircle },
  { key: "submitted", label: "Submitted", icon: Send },
  { key: "overdue", label: "Overdue", icon: AlertCircle },
  { key: "completed", label: "Completed", icon: CheckCircle2 },
  { key: "archived", label: "Archived", icon: Archive },
  { key: "trash", label: "Trash", icon: Trash2, adminOnly: true },
];

export default function Tasks() {
  const { employee, role, performer, user } = useOutletContext();
  const { toast } = useToast();
  const [tasks, setTasks] = useState([]);
  const [trashedTasks, setTrashedTasks] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState(null);
  const [search, setSearch] = useState("");
  const [activeTab, setActiveTab] = useState("all");
  const [scopeFilter, setScopeFilter] = useState("all");
  const [view, setView] = useState("list");
  const [reportTask, setReportTask] = useState(null);
  const [reportViewTask, setReportViewTask] = useState(null);
  const [feedbackTask, setFeedbackTask] = useState(null);
  const [viewTask, setViewTask] = useState(null);
  const [assigneeDeptFilter, setAssigneeDeptFilter] = useState("all");
  const [feedbackCounts, setFeedbackCounts] = useState({});
  const [uploadingAttachment, setUploadingAttachment] = useState(false);
  const [targetModalOpen, setTargetModalOpen] = useState(false);
  const [targetConfig, setTargetConfig] = useState(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const [form, setForm] = useState({
    title: "", description: "", assigned_to_ids: [],
    priority: "Medium", weight: 2,
    deadline: "", expected_completion_date: "",
    attachment_file_url: "", attachment_file_name: "",
    department_id: "",
  });

  const isExec = isExecutiveSuperAdminOrCEO(user, employee, role);
  const isAdmin = ["Super Administrator", "Administrator", "Director of Operations", "Department Manager", "Chief Executive Officer"].includes(role) || isExec;
  const isExecutiveAdmin = ["Super Administrator", "Administrator", "Director of Operations", "Chief Executive Officer"].includes(role) || user?.role === "admin" || isExec;
  const isSecretary = role === "Secretary";
  const canAssignToAnyone = ["Super Administrator", "Administrator", "Director of Operations", "Department Manager", "Chief Executive Officer"].includes(role) || isExec;

  const isAdministrator = (emp) => isAdministratorRole(emp);

  const isAssignee = (task) =>
    !!(task && (task.assigned_to_ids || []).some((id) => (employee && id === employee.id) || (user && id === user.id)));

  const canEdit = (task) => canEditTask(task, employee, user, role, departments);
  const canDelete = (task) => canDeleteTask(task, employee, user, role, departments);
  const canApprove = (task) => canApproveTask(task, employee, user, role, departments);
  const canManage = (task) => canManageTask(task, employee, user, role, departments);

  const isAssigner = (task) => canApprove(task);

  const loadFeedbackCounts = async () => {
    try {
      const list = await TaskFeedback.list("-created_date", 1000);
      const counts = {};
      (list || []).forEach((f) => {
        if (f.task_id) {
          counts[f.task_id] = (counts[f.task_id] || 0) + 1;
        }
      });
      setFeedbackCounts(counts);
    } catch (_) {}
  };

  const loadData = async () => {
    try {
      const [allTasks, emps, depts, feedbacks, targets] = await Promise.all([
        Task.list("-created_date", 300),
        Employee.list("-created_date", 300),
        Department.list("-created_date", 100),
        TaskFeedback.list("-created_date", 1000).catch(() => []),
        TaskTargets.get().catch(() => null),
      ]);
      const myTasks = allTasks || [];
      const activeTasks = myTasks.filter((t) => !t.deleted);
      setTasks(activeTasks);
      setTrashedTasks(myTasks.filter((t) => t.deleted));
      setEmployees(emps || []);
      setDepartments(depts || []);
      setTargetConfig(targets);

      const counts = {};
      (feedbacks || []).forEach((f) => {
        if (f.task_id) {
          counts[f.task_id] = (counts[f.task_id] || 0) + 1;
        }
      });
      setFeedbackCounts(counts);

      if (employee) markTasksSeen(activeTasks, emps || []);
    } catch (e) {
      toast({ title: "Error", description: "Failed to load tasks", variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { loadData(); }, [employee]);

  // Sync initial scope from URL query param if present (?scope=mine|department|other|all)
  useEffect(() => {
    const scopeParam = searchParams.get("scope");
    if (scopeParam && ["all", "mine", "department", "other"].includes(scopeParam)) {
      setScopeFilter(scopeParam);
    }
  }, [searchParams]);

  // Handle opening feedback or task details directly if redirected via notification (e.g. ?feedback_task_id=XYZ or ?view_task_id=XYZ)
  useEffect(() => {
    const feedbackId = searchParams.get("feedback_task_id");
    if (feedbackId && tasks.length > 0) {
      const targetTask = tasks.find((t) => t.id === feedbackId);
      if (targetTask) {
        setFeedbackTask(targetTask);
      }
    }
    const viewTaskId = searchParams.get("view_task_id") || searchParams.get("task_id");
    if (viewTaskId && tasks.length > 0) {
      const targetTask = tasks.find((t) => t.id === viewTaskId);
      if (targetTask) {
        setViewTask(targetTask);
      }
    }
  }, [searchParams, tasks]);

  // Handle prefilling if redirected from To-Do list ("Convert to Official Task")
  useEffect(() => {
    if (loading) return;
    const convertTitle = searchParams.get("convert_title");
    const convertDesc = searchParams.get("convert_desc");
    const assignTo = searchParams.get("assign_to");
    const prio = searchParams.get("priority");
    if (convertTitle) {
      const weights = { Low: 1, Medium: 2, High: 3, Urgent: 5 };
      let initialAssignees = [];
      if (assignTo && assignTo !== employee?.id) {
        const targetEmp = employees.find((e) => e.id === assignTo);
        if (targetEmp && !isAdministrator(targetEmp)) {
          initialAssignees = [assignTo];
        }
      }
      openCreate({
        title: convertTitle,
        description: convertDesc || "",
        assigned_to_ids: initialAssignees,
        priority: prio || "Medium",
        weight: weights[prio] || 2,
      });
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, loading]);

  const markTasksSeen = async (myTasks, emps) => {
    if (!employee) return;
    const unseen = myTasks.filter((t) =>
      (t.assigned_to_ids || []).includes(employee.id) &&
      !((t.seen_by_ids || []).includes(employee.id)) &&
      !t.archived && t.status !== "Archived"
    );
    for (const task of unseen) {
      try {
        const seenBy = [...(task.seen_by_ids || []), employee.id];
        await Task.update(task.id, {
          seen_by_ids: seenBy,
          last_seen_date: new Date().toISOString(),
        });
        if (task.assigned_by_id && task.assigned_by_id !== employee.id) {
          const mgr = emps.find((e) => e.id === task.assigned_by_id);
          if (mgr) {
            await createNotification(mgr.user_id || mgr.id, mgr.id, "Task Seen", `${employee.full_name} has seen the task "${task.title}"`, "task_seen", task.id, "/tasks");
          }
        }
      } catch (e) { }
    }
  };

  const openCreate = (prefill = {}) => {
    setEditing(null);
    setForm({
      title: prefill.title || "",
      description: prefill.description || "",
      assigned_to_ids: prefill.assigned_to_ids || [],
      priority: prefill.priority || "Medium",
      weight: prefill.weight || 2,
      deadline: prefill.deadline || "",
      expected_completion_date: prefill.expected_completion_date || "",
      attachment_file_url: prefill.attachment_file_url || "",
      attachment_file_name: prefill.attachment_file_name || "",
      department_id: prefill.department_id || "",
    });
    setShowForm(true);
  };

  const openEdit = (task) => {
    if (!canEdit(task)) {
      toast({
        title: "Access Denied",
        description: "Only the person who assigned the task or the department manager can edit this task.",
        variant: "destructive"
      });
      return;
    }
    setEditing(task);
    setForm({
      title: task.title || "",
      description: task.description || "",
      assigned_to_ids: task.assigned_to_ids || [],
      priority: task.priority || "Medium",
      weight: task.weight || (task.priority === "Urgent" ? 5 : task.priority === "High" ? 3 : task.priority === "Low" ? 1 : 2),
      deadline: task.deadline ? task.deadline.slice(0, 16) : "",
      expected_completion_date: task.expected_completion_date || "",
      attachment_file_url: task.attachment_file_url || "",
      attachment_file_name: task.attachment_file_name || "",
      department_id: task.department_id || "",
    });
    setShowForm(true);
  };

  const handleAttachmentUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingAttachment(true);
    try {
      const res = await UploadFile({ file });
      setForm((prev) => ({ ...prev, attachment_file_url: res.file_url, attachment_file_name: file.name }));
    } catch (err) {
      toast({ title: "Error", description: "Upload failed", variant: "destructive" });
    } finally {
      setUploadingAttachment(false);
    }
  };

  const toggleAssignee = (empId) => {
    setForm((prev) => ({
      ...prev,
      assigned_to_ids: prev.assigned_to_ids.includes(empId)
        ? prev.assigned_to_ids.filter((id) => id !== empId)
        : [...prev.assigned_to_ids, empId],
    }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const finalAssigneeIds = form.assigned_to_ids || [];
    if (finalAssigneeIds.length === 0) {
      toast({ title: "Error", description: "Please assign at least one staff member", variant: "destructive" });
      return;
    }
    if (employee && finalAssigneeIds.includes(employee.id)) {
      toast({
        title: "Self-Assignment Blocked",
        description: "Staff members cannot assign official performance tasks to themselves. Use the To-Do list for personal tasks.",
        variant: "destructive",
      });
      return;
    }
    if (finalAssigneeIds.some((id) => isAdministrator(employees.find((e) => e.id === id)))) {
      toast({
        title: "Assignment Blocked",
        description: "Tasks cannot be assigned to Administrators. Administrators oversee operations rather than receiving performance task assignments.",
        variant: "destructive",
      });
      return;
    }
    const todayDate = new Date().toISOString().split("T")[0];
    const prevExp = editing?.expected_completion_date ? String(editing.expected_completion_date).split("T")[0] : "";
    if ((!editing || (form.expected_completion_date && form.expected_completion_date !== prevExp)) && form.expected_completion_date && form.expected_completion_date < todayDate) {
      toast({
        title: "Invalid Date",
        description: "Expected completion date cannot be in the past. Please select today or a future date.",
        variant: "destructive",
      });
      return;
    }
    const currentDeadlineStr = editing?.deadline ? new Date(editing.deadline).toISOString().slice(0, 16) : "";
    if ((!editing || (form.deadline && form.deadline !== currentDeadlineStr)) && form.deadline && new Date(form.deadline) < new Date()) {
      toast({
        title: "Invalid Deadline",
        description: "Task deadline cannot be in the past. Please select a future date and time.",
        variant: "destructive",
      });
      return;
    }

    const assignedNames = finalAssigneeIds
      .map((id) => employees.find((emp) => emp.id === id)?.full_name)
      .filter(Boolean);
    const firstAssignee = finalAssigneeIds.length > 0 ? employees.find((emp) => emp.id === finalAssigneeIds[0]) : null;
    const taskDeptId = form.department_id || firstAssignee?.department_id || employee?.department_id || null;
    const data = {
      title: form.title,
      description: form.description,
      department_id: taskDeptId,
      assigned_to_ids: finalAssigneeIds,
      assigned_to_names: assignedNames,
      assigned_by_id: performer.id,
      assigned_by_name: performer.name,
      priority: form.priority || "Medium",
      weight: form.weight || (form.priority === "Urgent" ? 5 : form.priority === "High" ? 3 : form.priority === "Low" ? 1 : 2),
      deadline: form.deadline,
      expected_completion_date: form.expected_completion_date,
      attachment_file_url: form.attachment_file_url,
      attachment_file_name: form.attachment_file_name,
      status: editing?.status || "Pending",
    };
    try {
      if (editing) {
        await Task.update(editing.id, data);
        await logAudit("Edited Task", "Task", editing.id, data.title, performer, "Task details updated");
        toast({ title: "Updated", description: "Task updated successfully" });
      } else {
        const created = await Task.create(data);
        await logAudit("Created Task", "Task", created.id, data.title, performer, `Assigned to ${assignedNames.join(", ")}`);
        for (const empId of finalAssigneeIds) {
          const emp = employees.find((e) => e.id === empId);
          if (emp) {
            await createNotification(emp.user_id || empId, empId, "New Task Assigned", `You have been assigned: "${data.title}"`, "task_assigned", created.id, "/tasks");
          }
        }
        toast({ title: "Created", description: "Task assigned successfully" });
      }
      setShowForm(false);
      loadData();
    } catch (e) {
      toast({ title: "Error", description: e?.message || "Failed to save task", variant: "destructive" });
    }
  };

  const handleStart = async (task) => {
    if (!isAssignee(task)) {
      toast({ title: "Denied", description: "Only the assigned staff member can start this task", variant: "destructive" });
      return;
    }
    if (task.status !== "Pending") return;
    try {
      const starterId = employee?.id || performer?.id || user?.id;
      const starterName = employee?.full_name || performer?.name || user?.full_name || "Staff Member";
      await Task.update(task.id, {
        status: "In Progress",
        doer_started: true,
        doer_started_date: new Date().toISOString(),
        doer_started_by_id: starterId,
        doer_started_by_name: starterName,
        progress_pct: 25,
      });
      await logAudit("Started Task", "Task", task.id, task.title, performer, "Doer started work");
      if (task.assigned_by_id && task.assigned_by_id !== starterId) {
        const mgr = employees.find((e) => e.id === task.assigned_by_id);
        if (mgr) await createNotification(mgr.user_id || mgr.id, mgr.id, "Task Started", `${starterName} started working on "${task.title}"`, "task_started", task.id, "/tasks");
      }
      toast({ title: "Started", description: "Task is now in progress" });
      loadData();
    } catch (e) {
      toast({ title: "Error", description: e?.message || "Failed to start task", variant: "destructive" });
    }
  };

  const handleSubmitReport = async (heading, report, fileUrl, fileName) => {
    const task = reportTask;
    if (!task) return;
    if (!isAssignee(task)) {
      toast({ title: "Denied", description: "Only the assigned staff member can submit a report", variant: "destructive" });
      return;
    }
    if (task.status !== "In Progress" && task.status !== "Submitted") {
      toast({ title: "Error", description: "Start the task before submitting a report", variant: "destructive" });
      return;
    }
    try {
      const submitterId = employee?.id || performer?.id || user?.id;
      const submitterName = employee?.full_name || performer?.name || user?.full_name || "Staff Member";
      await Task.update(task.id, {
        status: "Submitted",
        completion_report_heading: heading,
        completion_report: report,
        completion_report_file_url: fileUrl || "",
        completion_report_file_name: fileName || "",
        completion_report_date: new Date().toISOString(),
        submitted_date: new Date().toISOString(),
        submitted_by_id: submitterId,
        submitted_by_name: submitterName,
        progress_pct: 90,
      });
      await logAudit("Submitted Task for Approval", "Task", task.id, task.title, performer, "Completion report submitted");
      if (task.assigned_by_id) {
        const mgr = employees.find((e) => e.id === task.assigned_by_id);
        if (mgr) await createNotification(mgr.user_id || mgr.id, mgr.id, "Task Submitted for Approval", `${submitterName} submitted "${task.title}" for your approval`, "task_submitted", task.id, "/tasks");
      }
      toast({ title: "Submitted", description: "Task submitted for approval" });
      setReportTask(null);
      loadData();
    } catch (e) {
      toast({ title: "Error", description: e?.message || "Failed to submit report", variant: "destructive" });
    }
  };

  const handleApprove = async (task) => {
    if (!isAssigner(task)) {
      toast({ title: "Denied", description: "Only the task assigner or admin can approve", variant: "destructive" });
      return;
    }
    if (task.status !== "Submitted") return;
    const today = new Date().toISOString().split("T")[0];
    const submittedOrNow = task.submitted_date ? new Date(task.submitted_date) : new Date();
    const completedOnTime = task.deadline
      ? submittedOrNow <= new Date(task.deadline)
      : true;
    try {
      const approverId = employee?.id || performer?.id || user?.id;
      const approverName = employee?.full_name || performer?.name || user?.full_name || "Administrator";
      await Task.update(task.id, {
        status: "Completed",
        completed_date: today,
        completed_on_time: completedOnTime,
        approved_by_id: approverId,
        approved_by_name: approverName,
        approved_date: new Date().toISOString(),
        progress_pct: 100,
      });
      await logAudit("Approved Task", "Task", task.id, task.title, performer, "Task approved and completed");
      for (const empId of task.assigned_to_ids || []) {
        const emp = employees.find((e) => e.id === empId);
        if (emp) await createNotification(emp.user_id || emp.id, emp.id, "Task Approved", `"${task.title}" has been approved and marked complete`, "task_approved", task.id, "/tasks");
      }
      toast({ title: "Approved", description: "Task approved and completed" });
      loadData();
    } catch (e) {
      toast({ title: "Error", description: e?.message || "Failed to approve task", variant: "destructive" });
    }
  };

  const handleReject = async (task) => {
    if (!isAssigner(task)) {
      toast({ title: "Denied", description: "Only the task assigner or admin can reject", variant: "destructive" });
      return;
    }
    const reason = prompt("Reason for rejection (optional):") || "";
    try {
      await Task.update(task.id, {
        status: "In Progress",
        rejection_reason: reason,
      });
      await logAudit("Rejected Task Submission", "Task", task.id, task.title, performer, reason || "Submission rejected");
      for (const empId of task.assigned_to_ids || []) {
        const emp = employees.find((e) => e.id === empId);
        if (emp) await createNotification(emp.user_id || emp.id, emp.id, "Task Needs Revision", `"${task.title}" was not approved. ${reason}`, "task_rejected", task.id, "/tasks");
      }
      toast({ title: "Rejected", description: "Task sent back for revision" });
      loadData();
    } catch (e) {
      toast({ title: "Error", description: e?.message || "Failed to reject task", variant: "destructive" });
    }
  };

  const handleStatusChange = async (task, newStatus) => {
    if (newStatus === "In Progress") return handleStart(task);
    if (newStatus === "Submitted") {
      toast({ title: "Info", description: "Use the 'Submit Report' button to send for approval" });
      return;
    }
    if (newStatus === "Completed") {
      if (task.status !== "Submitted") {
        toast({ title: "Cannot complete", description: "Task must be submitted for approval first", variant: "destructive" });
        return;
      }
      return handleApprove(task);
    }
    if (newStatus === "Pending") {
      if (!isAssigner(task)) {
        toast({ title: "Denied", description: "Only the assigner or admin can reopen", variant: "destructive" });
        return;
      }
      try {
        // Clear the "Completed" markers along with the status, or the card
        // shows a Pending badge next to a stale "Completed" date/approver.
        // The submitted report itself is kept as a historical record.
        await Task.update(task.id, {
          status: "Pending",
          progress_pct: 0,
          completed_date: "",
          completed_on_time: null,
          approved_by_id: "",
          approved_by_name: "",
          approved_date: "",
          doer_started: false,
          doer_started_date: "",
          doer_started_by_id: "",
          doer_started_by_name: "",
        });
        await logAudit("Reopened Task", "Task", task.id, task.title, performer, "");
        toast({ title: "Reopened", description: "Task reopened" });
        loadData();
      } catch (e) {
        toast({ title: "Error", description: e?.message || "Failed to reopen task", variant: "destructive" });
      }
    }
  };

  const handleArchive = async (task) => {
    try {
      // "archived" is an independent flag, not a substitute for the real
      // workflow status - toggling it must never overwrite status, or
      // restoring a task always lands it on the wrong state.
      await Task.update(task.id, { archived: !task.archived });
      await logAudit(task.archived ? "Unarchived Task" : "Archived Task", "Task", task.id, task.title, performer, "");
      toast({ title: "Updated", description: task.archived ? "Task restored" : "Task archived" });
      loadData();
    } catch (e) {
      toast({ title: "Error", description: "Failed to archive task", variant: "destructive" });
    }
  };

  const handleDelete = async (task) => {
    if (!canDelete(task)) {
      toast({
        title: "Access Denied",
        description: "Only the person who assigned the task or the department manager can delete this task.",
        variant: "destructive"
      });
      return;
    }
    if (!confirm(`Move "${task.title}" to Trash? You can restore it later from the Trash tab.`)) return;
    try {
      await Task.update(task.id, { deleted: true, deleted_date: new Date().toISOString() });
      await logAudit("Deleted Task", "Task", task.id, task.title, performer, "Moved to trash");
      toast({ title: "Moved to Trash", description: "Task can be restored from the Trash tab" });
      loadData();
    } catch (e) {
      toast({ title: "Error", description: "Failed to delete task", variant: "destructive" });
    }
  };

  const handleRestoreFromTrash = async (task) => {
    try {
      await Task.update(task.id, { deleted: false, deleted_date: "" });
      await logAudit("Restored Task", "Task", task.id, task.title, performer, "Restored from trash");
      toast({ title: "Restored", description: "Task restored" });
      loadData();
    } catch (e) {
      toast({ title: "Error", description: "Failed to restore task", variant: "destructive" });
    }
  };

  const handlePermanentDelete = async (task) => {
    if (!canDelete(task)) {
      toast({ title: "Denied", description: "Only the person who assigned the task or the department manager can delete this task", variant: "destructive" });
      return;
    }
    if (!confirm(`Permanently delete "${task.title}"? This cannot be undone.`)) return;
    try {
      await Task.delete(task.id);
      await logAudit("Permanently Deleted Task", "Task", task.id, task.title, performer, "Removed from trash permanently");
      toast({ title: "Deleted", description: "Task permanently deleted" });
      loadData();
    } catch (e) {
      toast({ title: "Error", description: "Failed to permanently delete task", variant: "destructive" });
    }
  };

  const isTrashView = activeTab === "trash";

  const scopeCounts = {
    all: tasks.length,
    mine: tasks.filter((t) => getTaskScope(t, employee, user, employees) === "mine").length,
    department: tasks.filter((t) => getTaskScope(t, employee, user, employees) === "department").length,
    other: tasks.filter((t) => getTaskScope(t, employee, user, employees) === "other").length,
  };

  const scopeFilteredTasks = (isTrashView ? trashedTasks : tasks).filter((task) => {
    if (scopeFilter === "all") return true;
    const s = getTaskScope(task, employee, user, employees);
    return s === scopeFilter;
  });

  const filtered = scopeFilteredTasks.filter((task) => {
    const matchSearch = !search ||
      task.title?.toLowerCase().includes(search.toLowerCase()) ||
      task.description?.toLowerCase().includes(search.toLowerCase()) ||
      (task.assigned_to_names || []).some((n) => n?.toLowerCase().includes(search.toLowerCase()));

    let matchTab = true;
    if (activeTab === "pending") matchTab = task.status === "Pending";
    else if (activeTab === "in_progress") matchTab = task.status === "In Progress";
    else if (activeTab === "submitted") matchTab = task.status === "Submitted";
    else if (activeTab === "overdue") matchTab = isOverdue(task);
    else if (activeTab === "completed") matchTab = task.status === "Completed";
    else if (activeTab === "archived") matchTab = task.status === "Archived" || task.archived;
    return matchSearch && matchTab;
  });

  const counts = {
    all: scopeFilteredTasks.length,
    pending: scopeFilteredTasks.filter((t) => t.status === "Pending").length,
    in_progress: scopeFilteredTasks.filter((t) => t.status === "In Progress").length,
    submitted: scopeFilteredTasks.filter((t) => t.status === "Submitted").length,
    overdue: scopeFilteredTasks.filter((t) => isOverdue(t)).length,
    completed: scopeFilteredTasks.filter((t) => t.status === "Completed").length,
    archived: scopeFilteredTasks.filter((t) => t.status === "Archived" || t.archived).length,
    trash: trashedTasks.length,
  };

  const canEditTaskItem = (task) => canEdit(task);

  const boardTasks = scopeFilteredTasks.filter((t) => {
    if (t.status === "Archived" || t.archived) return false;
    if (!search) return true;
    return (
      t.title?.toLowerCase().includes(search.toLowerCase()) ||
      t.description?.toLowerCase().includes(search.toLowerCase()) ||
      (t.assigned_to_names || []).some((n) => n?.toLowerCase().includes(search.toLowerCase()))
    );
  });

  const seenNames = (task) => (task.seen_by_ids || [])
    .map((id) => employees.find((e) => e.id === id)?.full_name)
    .filter(Boolean);

  const defaultMonthlyTarget = targetConfig?.default_monthly_target || DEFAULT_MONTHLY_TASK_TARGET;
  const evalEmployees = employees.filter((e) => e.status === "active" && !isAdministrator(e));
  const getEmpMonthlyTarget = (empObj) => {
    if (!empObj) return defaultMonthlyTarget;
    const match = (targetConfig?.employees || []).find((e) => e.id === empObj.id);
    if (match?.effective_target) return match.effective_target;
    if (empObj.monthly_task_target) return empObj.monthly_task_target;
    const deptMatch = departments.find((d) => d.id === empObj.department_id);
    if (deptMatch?.monthly_task_target) return deptMatch.monthly_task_target;
    return defaultMonthlyTarget;
  };

  // Current month target calculation for active scope
  const currentMonthScopedTasks = filterTasksByPeriod(
    scopeFilteredTasks.filter((t) => !t.deleted),
    "monthly"
  );
  let activeScopeMonthlyTarget = defaultMonthlyTarget;
  if (scopeFilter === "mine" && employee) {
    activeScopeMonthlyTarget = getEmpMonthlyTarget(employee);
  } else if (scopeFilter === "department" && employee) {
    const empDeptIds = [
      employee.department_id,
      ...(Array.isArray(employee.department_ids) ? employee.department_ids : []),
    ].filter(Boolean);
    const deptEvalEmps = evalEmployees.filter(
      (e) =>
        (e.department_id && empDeptIds.includes(e.department_id)) ||
        (Array.isArray(e.department_ids) && e.department_ids.some((id) => empDeptIds.includes(id)))
    );
    activeScopeMonthlyTarget =
      deptEvalEmps.length > 0
        ? deptEvalEmps.reduce((sum, e) => sum + getEmpMonthlyTarget(e), 0)
        : defaultMonthlyTarget;
  } else if (scopeFilter === "all") {
    activeScopeMonthlyTarget =
      evalEmployees.length > 0
        ? evalEmployees.reduce((sum, e) => sum + getEmpMonthlyTarget(e), 0)
        : defaultMonthlyTarget;
  }
  const currentMonthPerf = calculatePerformance(currentMonthScopedTasks, activeScopeMonthlyTarget);
  const currentMonthLabel = new Date().toLocaleDateString("en-US", { month: "long", year: "numeric" });

  // Local datetime string for min attribute on new tasks
  const nowLocal = new Date();
  const localMinDateTime = new Date(nowLocal.getTime() - nowLocal.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
  const localMinDate = localMinDateTime.slice(0, 10);

  if (loading) {
    return <div className="flex items-center justify-center h-96"><div className="w-8 h-8 border-4 border-amber-400 border-t-transparent rounded-full animate-spin" /></div>;
  }

  return (
    <div className="space-y-6 pb-20">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-heading font-bold text-slate-900">Tasks</h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">View, track, and manage all assigned tasks across the organization</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isAdmin && (
            <Button
              variant="outline"
              onClick={() => setTargetModalOpen(true)}
              className="w-full sm:w-auto"
            >
              <Target className="w-4 h-4 mr-1.5" /> Set Task Targets ({defaultMonthlyTarget}/mo)
            </Button>
          )}
          <Button onClick={() => openCreate()} className="bg-slate-800 hover:bg-slate-900 w-full sm:w-auto shadow-xs">
            <Plus className="w-4 h-4 mr-1" /> New Task
          </Button>
        </div>
      </div>

      {/* Monthly Target Progress Bar */}
      {!isTrashView && scopeFilter !== "other" && (
        <div className="bg-white rounded-xl border border-slate-200 p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Target className="w-4 h-4 text-slate-600" />
              <span className="text-sm font-semibold text-slate-900">
                {currentMonthLabel} Target Progress
              </span>
              <span className="text-xs text-slate-500">
                ({scopeFilter === "mine" ? "My Target" : scopeFilter === "department" ? "Department Target" : "Company Target"})
              </span>
            </div>
            <p className="text-xs text-slate-500">
              Completed <strong className="text-slate-900">{currentMonthPerf.completed}</strong> of{" "}
              <strong className="text-slate-900">{activeScopeMonthlyTarget}</strong> target tasks this month ({currentMonthPerf.targetAchievementPct}%) •{" "}
              {currentMonthPerf.assigned} assigned this month
            </p>
          </div>
          <div className="flex items-center gap-4 min-w-[240px]">
            <div className="flex-1">
              <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                <div
                  className={cn(
                    "h-full rounded-full transition-all",
                    currentMonthPerf.targetAchievementPct >= 100
                      ? "bg-emerald-600"
                      : currentMonthPerf.targetAchievementPct >= 60
                      ? "bg-slate-800"
                      : "bg-amber-500"
                  )}
                  style={{ width: `${Math.min(100, currentMonthPerf.targetAchievementPct)}%` }}
                />
              </div>
              <div className="flex justify-between text-[11px] text-slate-500 mt-1">
                <span>Marks vs Target</span>
                <span className="font-semibold text-slate-900">{currentMonthPerf.score} / 100</span>
              </div>
            </div>
            <Link
              to="/performance"
              className="text-xs font-medium text-slate-700 hover:text-slate-900 underline shrink-0"
            >
              Details
            </Link>
          </div>
        </div>
      )}

      {/* Scope Selector: All / My Tasks / Department / Other Departments */}
      <div className="bg-slate-100/90 p-1 rounded-xl flex items-center gap-1 border border-slate-200 overflow-x-auto no-scrollbar w-full sm:w-auto">
        <button
          type="button"
          onClick={() => {
            setScopeFilter("all");
            setSearchParams((prev) => { prev.set("scope", "all"); return prev; });
          }}
          className={cn(
            "flex items-center gap-2 px-3 sm:px-3.5 py-2 rounded-lg text-xs font-semibold transition-all shrink-0 whitespace-nowrap",
            scopeFilter === "all"
              ? "bg-white text-slate-900 shadow-sm border border-slate-200"
              : "text-slate-600 hover:text-slate-900 hover:bg-white/50"
          )}
        >
          <CheckSquare className="w-3.5 h-3.5 text-slate-500" />
          <span>All Tasks</span>
          <span className={cn("px-1.5 py-0.5 rounded-full text-[10px] font-bold", scopeFilter === "all" ? "bg-slate-900 text-white" : "bg-slate-200 text-slate-700")}>
            {scopeCounts.all}
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            setScopeFilter("mine");
            setSearchParams((prev) => { prev.set("scope", "mine"); return prev; });
          }}
          className={cn(
            "flex items-center gap-2 px-3 sm:px-3.5 py-2 rounded-lg text-xs font-semibold transition-all shrink-0 whitespace-nowrap",
            scopeFilter === "mine"
              ? "bg-blue-600 text-white shadow-sm"
              : "text-slate-600 hover:text-slate-900 hover:bg-white/50"
          )}
        >
          <User className="w-3.5 h-3.5" />
          <span>My Tasks</span>
          <span className={cn("px-1.5 py-0.5 rounded-full text-[10px] font-bold", scopeFilter === "mine" ? "bg-white text-blue-700" : "bg-blue-100 text-blue-700")}>
            {scopeCounts.mine}
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            setScopeFilter("department");
            setSearchParams((prev) => { prev.set("scope", "department"); return prev; });
          }}
          className={cn(
            "flex items-center gap-2 px-3 sm:px-3.5 py-2 rounded-lg text-xs font-semibold transition-all shrink-0 whitespace-nowrap",
            scopeFilter === "department"
              ? "bg-purple-600 text-white shadow-sm"
              : "text-slate-600 hover:text-slate-900 hover:bg-white/50"
          )}
        >
          <Building2 className="w-3.5 h-3.5" />
          <span>Department Tasks</span>
          <span className={cn("px-1.5 py-0.5 rounded-full text-[10px] font-bold", scopeFilter === "department" ? "bg-white text-purple-700" : "bg-purple-100 text-purple-700")}>
            {scopeCounts.department}
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            setScopeFilter("other");
            setSearchParams((prev) => { prev.set("scope", "other"); return prev; });
          }}
          className={cn(
            "flex items-center gap-2 px-3 sm:px-3.5 py-2 rounded-lg text-xs font-semibold transition-all shrink-0 whitespace-nowrap",
            scopeFilter === "other"
              ? "bg-slate-800 text-white shadow-sm"
              : "text-slate-600 hover:text-slate-900 hover:bg-white/50"
          )}
        >
          <Users className="w-3.5 h-3.5" />
          <span>Other Departments</span>
          <span className={cn("px-1.5 py-0.5 rounded-full text-[10px] font-bold", scopeFilter === "other" ? "bg-white text-slate-800" : "bg-slate-200 text-slate-700")}>
            {scopeCounts.other}
          </span>
        </button>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1 sm:pb-0">
        {TABS.filter((tab) => !tab.adminOnly || isAdmin || isSecretary).map((tab) => {
          const Icon = tab.icon;
          return (
            <button key={tab.key} onClick={() => setActiveTab(tab.key)}
              className={cn(
                "flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors shrink-0 whitespace-nowrap",
                activeTab === tab.key ? "bg-slate-800 text-white shadow-xs" : "bg-white text-slate-600 border border-slate-200 hover:bg-slate-50"
              )}>
              <Icon className="w-3.5 h-3.5" /> {tab.label}
              <span className={cn("text-[10px] font-bold px-1.5 py-0.2 rounded-full", activeTab === tab.key ? "bg-white/20 text-white" : "bg-slate-100 text-slate-600")}>{counts[tab.key]}</span>
            </button>
          );
        })}
      </div>

      {/* Search + view toggle */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative w-full sm:max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search tasks by title, description, or staff..." className="pl-9 text-xs sm:text-sm" />
        </div>
        <div className="flex items-center gap-1 bg-white border border-slate-200 rounded-lg p-1 self-end sm:self-auto shrink-0 shadow-2xs">
          <button onClick={() => setView("list")} className={cn("flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors", view === "list" ? "bg-slate-800 text-white" : "text-slate-600 hover:bg-slate-100")}>
            <List className="w-3.5 h-3.5" /> List
          </button>
          <button onClick={() => setView("board")} className={cn("flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors", view === "board" ? "bg-slate-800 text-white" : "text-slate-600 hover:bg-slate-100")}>
            <LayoutGrid className="w-3.5 h-3.5" /> Board
          </button>
        </div>
      </div>

      {/* Task board / list */}
      {isTrashView ? (
        <div className="space-y-3">
          {filtered.length === 0 ? (
            <div className="bg-white rounded-xl border border-slate-200 p-12 text-center">
              <Trash2 className="w-12 h-12 text-slate-300 mx-auto mb-3" />
              <p className="text-slate-500">Trash is empty</p>
            </div>
          ) : (
            filtered.map((task) => (
              <div key={task.id} className="bg-white rounded-xl border border-slate-200 p-4 hover:shadow-md transition-shadow">
                <div className="flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-slate-900 truncate">{task.title}</h3>
                    <p className="text-xs text-slate-400 mt-1">Deleted {formatDateTime(task.deleted_date)}</p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button onClick={() => handleRestoreFromTrash(task)}
                      className="text-xs font-medium px-2.5 py-1.5 rounded-lg bg-emerald-50 text-emerald-600 hover:bg-emerald-100 transition-colors flex items-center gap-1">
                      <ArchiveRestore className="w-3.5 h-3.5" /> Restore
                    </button>
                    {canDelete(task) && (
                      <button onClick={() => handlePermanentDelete(task)}
                        className="text-xs font-medium px-2.5 py-1.5 rounded-lg bg-red-50 text-red-600 hover:bg-red-100 transition-colors flex items-center gap-1">
                        <Trash2 className="w-3.5 h-3.5" /> Delete Forever
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      ) : view === "board" ? (
        <KanbanBoard
          tasks={boardTasks}
          onMoveTask={handleStatusChange}
          onEditTask={openEdit}
          onArchiveTask={handleArchive}
          onDeleteTask={handleDelete}
          canEditTask={canEdit}
          canDeleteTask={canDelete}
          canArchiveTask={canManage}
          isAdmin={isAdmin || isSecretary}
          onOpenFeedback={(task) => setFeedbackTask(task)}
          feedbackCounts={feedbackCounts}
          onViewTask={(task) => setViewTask(task)}
          employee={employee}
          user={user}
          employeesList={employees}
          departments={departments}
        />
      ) : (
        <div className="space-y-3">
          {filtered.length === 0 ? (
            <div className="bg-white rounded-xl border border-slate-200 p-12 text-center">
              <CheckSquare className="w-12 h-12 text-slate-300 mx-auto mb-3" />
              <p className="text-slate-500">No tasks found</p>
            </div>
          ) : (
            filtered.map((task) => {
              const effStatus = getEffectiveStatus(task);
              const assignee = isAssignee(task);
              const approver = canApprove(task);
              const editor = canEdit(task);
              const deleter = canDelete(task);
              const manager = canManage(task);
              const seenBy = seenNames(task);
              const scope = getTaskScope(task, employee, user, employees);
              return (
                <div
                  key={task.id}
                  onClick={() => setViewTask(task)}
                  className="bg-white rounded-xl border border-slate-200 p-4 hover:shadow-md hover:border-blue-300 transition-all cursor-pointer group"
                >
                  <div className="flex items-start gap-4">
                    <div className={cn("w-1 self-stretch rounded-full",
                      task.status === "Completed" ? "bg-emerald-500" :
                        task.status === "Submitted" ? "bg-amber-500" :
                          task.status === "In Progress" ? "bg-blue-500" :
                            isOverdue(task) ? "bg-red-500" : "bg-slate-300")} />
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <h3 className="text-sm font-semibold text-slate-900 group-hover:text-blue-600 transition-colors break-words">{task.title}</h3>
                            {scope === "mine" ? (
                              <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200 flex items-center gap-1 shrink-0">
                                <User className="w-3 h-3" /> My Task
                              </span>
                            ) : scope === "department" ? (
                              <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-purple-50 text-purple-700 border border-purple-200 flex items-center gap-1 shrink-0">
                                <Building2 className="w-3 h-3" /> Department
                              </span>
                            ) : (
                              <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200 flex items-center gap-1 shrink-0">
                                <Users className="w-3 h-3" /> Other Dept
                              </span>
                            )}
                          </div>
                          {task.description && <p className="text-xs text-slate-500 mt-1 line-clamp-2">{task.description}</p>}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0 self-start sm:self-auto flex-wrap">
                          <PriorityBadge priority={task.priority || "Medium"} />
                          <span className="text-[11px] font-semibold text-slate-500 bg-slate-100 border border-slate-200 px-1.5 py-0.5 rounded" title="Performance weight points">
                            {task.weight || (task.priority === "Urgent" ? 5 : task.priority === "High" ? 3 : task.priority === "Low" ? 1 : 2)} pts
                          </span>
                          <StatusBadge status={effStatus} />
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-3 mt-3 text-xs text-slate-400">
                        {task.assigned_to_names?.length > 0 && (
                          <span className="flex items-center gap-1">
                            {task.assigned_to_names.slice(0, 2).join(", ")}
                            {task.assigned_to_names.length > 2 && ` +${task.assigned_to_names.length - 2}`}
                          </span>
                        )}
                        {task.deadline && (
                          <span className={cn("flex items-center gap-1", isOverdue(task) && "text-red-500 font-medium")}>
                            <Clock className="w-3 h-3" /> Due {formatDateTime(task.deadline)}
                          </span>
                        )}
                        {task.assigned_by_name && <span>by {task.assigned_by_name}</span>}
                        {seenBy.length > 0 && (
                          <span className="flex items-center gap-1 text-emerald-500" title={`Seen by ${seenBy.join(", ")}`}>
                            <Eye className="w-3 h-3" /> Seen by {seenBy.length}
                          </span>
                        )}
                        {task.doer_started && task.doer_started_by_name && (
                          <span className="text-blue-500">Started by {task.doer_started_by_name}</span>
                        )}
                        {task.completed_date && <span className="text-emerald-600">Completed {formatDate(task.completed_date)}</span>}
                      </div>

                      {/* Task attachment (from the assigner) */}
                      {task.attachment_file_url && (
                        <a href={task.attachment_file_url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}
                          className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-700">
                          <Paperclip className="w-3.5 h-3.5" /> {task.attachment_file_name || "Task attachment"}
                        </a>
                      )}

                      {/* Completion report indicator */}
                      {task.completion_report_heading && (
                        <button onClick={(e) => { e.stopPropagation(); setReportViewTask(task); }}
                          className="mt-2 ml-3 inline-flex items-center gap-1 text-xs font-medium text-amber-600 hover:text-amber-700">
                          <FileText className="w-3.5 h-3.5" /> {task.completion_report_heading}
                        </button>
                      )}

                      {/* Workflow actions */}
                      <div className="flex flex-wrap items-center gap-2 mt-3">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setViewTask(task);
                          }}
                          className="text-xs font-medium px-2.5 py-1 rounded-lg bg-blue-50 text-blue-700 hover:bg-blue-100 transition-colors flex items-center gap-1.5"
                          title="Click to view all task information and instructions"
                        >
                          <Eye className="w-3.5 h-3.5 text-blue-600" />
                          <span>View Details</span>
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setFeedbackTask(task);
                          }}
                          className="text-xs font-medium px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 hover:bg-slate-200 transition-colors flex items-center gap-1.5"
                          title="Ask questions, leave feedback, or discuss this task"
                        >
                          <MessageSquare className="w-3.5 h-3.5 text-blue-600" />
                          <span>Feedback</span>
                          {feedbackCounts[task.id] > 0 && (
                            <span className="px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-blue-600 text-white">
                              {feedbackCounts[task.id]}
                            </span>
                          )}
                        </button>
                        {assignee && task.status === "Pending" && (
                          <button onClick={(e) => { e.stopPropagation(); handleStart(task); }}
                            className="text-xs font-medium px-2.5 py-1 rounded-lg bg-blue-50 text-blue-600 hover:bg-blue-100 transition-colors flex items-center gap-1">
                            <Check className="w-3 h-3" /> Start Task
                          </button>
                        )}
                        {assignee && task.status === "In Progress" && (
                          <button onClick={(e) => { e.stopPropagation(); setReportTask(task); }}
                            className="text-xs font-medium px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-600 hover:bg-emerald-100 transition-colors flex items-center gap-1">
                            <Send className="w-3 h-3" /> Submit Report
                          </button>
                        )}
                        {task.status === "Submitted" && (
                          <span className="text-xs px-2 py-1 rounded-full bg-amber-50 text-amber-600 font-medium flex items-center gap-1">
                            <Clock className="w-3 h-3" /> Awaiting Approval
                          </span>
                        )}
                        {assignee && task.status === "Submitted" && (
                          <button onClick={(e) => { e.stopPropagation(); setReportTask(task); }}
                            className="text-xs font-medium px-2.5 py-1 rounded-lg bg-blue-50 text-blue-600 hover:bg-blue-100 transition-colors flex items-center gap-1">
                            <Send className="w-3 h-3" /> Resubmit
                          </button>
                        )}
                        {approver && task.status === "Submitted" && (
                          <>
                            <button onClick={(e) => { e.stopPropagation(); handleApprove(task); }}
                              className="text-xs font-medium px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-600 hover:bg-emerald-100 transition-colors flex items-center gap-1">
                              <CheckCircle2 className="w-3 h-3" /> Approve
                            </button>
                            <button onClick={(e) => { e.stopPropagation(); handleReject(task); }}
                              className="text-xs font-medium px-2.5 py-1 rounded-lg bg-red-50 text-red-600 hover:bg-red-100 transition-colors flex items-center gap-1">
                              <XCircle className="w-3 h-3" /> Reject
                            </button>
                          </>
                        )}
                        {approver && task.status === "Completed" && (
                          <button onClick={(e) => { e.stopPropagation(); handleStatusChange(task, "Pending"); }}
                            className="text-xs font-medium px-2.5 py-1 rounded-lg bg-slate-50 text-slate-600 hover:bg-slate-100 transition-colors">
                            Reopen
                          </button>
                        )}
                        {manager && (
                          <button onClick={(e) => { e.stopPropagation(); handleArchive(task); }} className="text-xs font-medium px-2.5 py-1 rounded-lg bg-zinc-50 text-zinc-600 hover:bg-zinc-100 transition-colors flex items-center gap-1">
                            {task.archived ? <ArchiveRestore className="w-3 h-3" /> : <Archive className="w-3 h-3" />}
                            {task.archived ? "Restore" : "Archive"}
                          </button>
                        )}
                        {editor && (
                          <button onClick={(e) => { e.stopPropagation(); openEdit(task); }} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500" title="Edit Task details">
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {deleter && (
                          <button onClick={(e) => { e.stopPropagation(); handleDelete(task); }} className="p-1.5 rounded-lg hover:bg-red-50 text-red-500" title="Delete Task">
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* Form Dialog */}
      {showForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50" onClick={() => setShowForm(false)}>
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg p-6 max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-xl font-heading font-bold text-slate-900">{editing ? "Edit Task" : "New Task"}</h2>
              <button onClick={() => setShowForm(false)} className="text-slate-400 hover:text-slate-600"><X className="w-5 h-5" /></button>
            </div>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <Label>Task Title *</Label>
                <Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required placeholder="e.g. Prepare quarterly report" />
              </div>
              <div>
                <Label>Description</Label>
                <Textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={3} />
              </div>
              <div>
                <Label className="mb-1 block">Department</Label>
                <Select
                  value={form.department_id || "auto"}
                  onValueChange={(val) => setForm({ ...form, department_id: val === "auto" ? "" : val })}
                >
                  <SelectTrigger className="mt-1">
                    <SelectValue placeholder="Automatic (from Assignees)" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="auto">Automatic (from Assignees / Creator)</SelectItem>
                    {departments.map((d) => (
                      <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <div className="flex items-center justify-between mb-1.5 flex-wrap gap-1">
                  <Label>Assign To *</Label>
                  <div className="flex items-center gap-2">
                    <Select
                      value={assigneeDeptFilter}
                      onValueChange={(val) => setAssigneeDeptFilter(val)}
                    >
                      <SelectTrigger className="h-7 text-xs w-[160px] py-0 px-2 bg-slate-50">
                        <SelectValue placeholder="Filter Department" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All Departments</SelectItem>
                        {departments.map((d) => (
                          <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {assigneeDeptFilter !== "all" && (
                      <button
                        type="button"
                        onClick={() => {
                          const deptStaff = employees.filter(
                            (e) =>
                              e.status === "active" &&
                              e.id !== employee?.id &&
                              !isAdministrator(e) &&
                              (e.department_id === assigneeDeptFilter ||
                                (Array.isArray(e.department_ids) && e.department_ids.includes(assigneeDeptFilter)))
                          );
                          const deptStaffIds = deptStaff.map((e) => e.id);
                          const allSelected = deptStaffIds.every((id) => form.assigned_to_ids.includes(id));
                          if (allSelected) {
                            setForm({
                              ...form,
                              assigned_to_ids: form.assigned_to_ids.filter((id) => !deptStaffIds.includes(id)),
                            });
                          } else {
                            setForm({
                              ...form,
                              assigned_to_ids: Array.from(new Set([...form.assigned_to_ids, ...deptStaffIds])),
                            });
                          }
                        }}
                        className="text-[11px] font-semibold text-blue-600 hover:text-blue-800 underline"
                      >
                        Toggle Department Staff
                      </button>
                    )}
                  </div>
                </div>

                <div className="border border-slate-200 rounded-lg p-3 max-h-48 overflow-y-auto space-y-1.5">
                  {employees
                    .filter((emp) => emp.status === "active" && emp.id !== employee?.id && !isAdministrator(emp))
                    .filter((emp) => {
                      if (assigneeDeptFilter === "all") return true;
                      return (
                        emp.department_id === assigneeDeptFilter ||
                        (Array.isArray(emp.department_ids) && emp.department_ids.includes(assigneeDeptFilter))
                      );
                    })
                    .map((emp) => (
                      <label key={emp.id} className="flex items-center gap-2 cursor-pointer hover:bg-slate-50 p-1.5 rounded">
                        <input
                          type="checkbox"
                          checked={form.assigned_to_ids.includes(emp.id)}
                          onChange={() => toggleAssignee(emp.id)}
                          className="rounded text-blue-600"
                        />
                        <span className="text-sm text-slate-700 font-medium">{emp.full_name}</span>
                        <span className="text-xs text-slate-400">
                          {emp.department_name || emp.role}
                        </span>
                      </label>
                    ))}
                  {employees.filter((e) => e.status === "active" && e.id !== employee?.id && !isAdministrator(e)).length === 0 && (
                    <p className="text-xs text-slate-400 p-2 text-center">No assignable staff members available</p>
                  )}
                </div>
                {form.assigned_to_ids.length > 0 && (
                  <p className="text-xs text-slate-500 mt-1">{form.assigned_to_ids.length} staff member(s) selected</p>
                )}
              </div>

              {/* Priority and Weight Selection */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>Priority & Impact *</Label>
                  <Select
                    value={form.priority}
                    onValueChange={(val) => {
                      const weights = { Low: 1, Medium: 2, High: 3, Urgent: 5 };
                      setForm({ ...form, priority: val, weight: weights[val] || 2 });
                    }}
                  >
                    <SelectTrigger className="mt-1">
                      <SelectValue placeholder="Select priority" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="Low">Low (Routine - 1 pt)</SelectItem>
                      <SelectItem value="Medium">Medium (Standard - 2 pts)</SelectItem>
                      <SelectItem value="High">High (Major - 3 pts)</SelectItem>
                      <SelectItem value="Urgent">Urgent (Critical - 5 pts)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>Performance Weight (pts)</Label>
                  <Input
                    type="number"
                    min={1}
                    max={10}
                    value={form.weight}
                    onChange={(e) => setForm({ ...form, weight: parseInt(e.target.value) || 1 })}
                    className="mt-1"
                  />
                  <p className="text-[11px] text-slate-400 mt-0.5">Determines score contribution</p>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>Deadline</Label>
                  <Input
                    type="datetime-local"
                    min={editing ? undefined : localMinDateTime}
                    value={form.deadline}
                    onChange={(e) => setForm({ ...form, deadline: e.target.value })}
                  />
                </div>
                <div>
                  <Label>Expected Completion Date</Label>
                  <Input
                    type="date"
                    min={editing ? undefined : localMinDate}
                    value={form.expected_completion_date}
                    onChange={(e) => setForm({ ...form, expected_completion_date: e.target.value })}
                  />
                </div>
              </div>
              <div>
                <Label>Attachment (optional)</Label>
                <p className="text-xs text-slate-400 mb-2">Attach any supporting material — a document, PDF, video, or any other file.</p>
                {form.attachment_file_url ? (
                  <div className="flex items-center justify-between px-3 py-2 rounded-lg border border-slate-200 bg-slate-50">
                    <span className="text-sm text-slate-700 flex items-center gap-1.5 truncate">
                      <Paperclip className="w-3.5 h-3.5 shrink-0" /> {form.attachment_file_name}
                    </span>
                    <button
                      type="button"
                      onClick={() => setForm({ ...form, attachment_file_url: "", attachment_file_name: "" })}
                      className="text-slate-400 hover:text-red-500 shrink-0"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                ) : (
                  <label className="cursor-pointer flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-sm text-slate-600 w-fit">
                    <Paperclip className="w-4 h-4" /> {uploadingAttachment ? "Uploading..." : "Attach a file"}
                    <input type="file" className="hidden" onChange={handleAttachmentUpload} disabled={uploadingAttachment} />
                  </label>
                )}
              </div>
              <div className="flex gap-2 pt-2">
                <Button type="button" variant="outline" className="flex-1" onClick={() => setShowForm(false)}>Cancel</Button>
                <Button type="submit" disabled={uploadingAttachment} className="flex-1 bg-slate-800 hover:bg-slate-900">{editing ? "Update" : "Create Task"}</Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Submit Report Dialog */}
      {reportTask && (
        <SubmitReportDialog
          task={reportTask}
          onSubmit={handleSubmitReport}
          onClose={() => setReportTask(null)}
        />
      )}

      {/* View Report Dialog */}
      {reportViewTask && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50" onClick={() => setReportViewTask(null)}>
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg p-6 max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-xl font-heading font-bold text-slate-900 flex items-center gap-2">
                <FileText className="w-5 h-5" /> Completion Report
              </h2>
              <button onClick={() => setReportViewTask(null)} className="text-slate-400 hover:text-slate-600"><X className="w-5 h-5" /></button>
            </div>
            <h3 className="font-semibold text-slate-900">{reportViewTask.completion_report_heading}</h3>
            <p className="text-xs text-slate-400 mt-1">
              Submitted by {reportViewTask.submitted_by_name || "—"} • {formatDateTime(reportViewTask.completion_report_date)}
            </p>
            <div className="mt-3 p-4 bg-slate-50 rounded-lg text-sm text-slate-700 whitespace-pre-wrap">
              {reportViewTask.completion_report}
            </div>
            {reportViewTask.completion_report_file_url && (
              <a
                href={reportViewTask.completion_report_file_url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-600 hover:text-amber-700 mt-3"
              >
                <FileText className="w-3.5 h-3.5" /> {reportViewTask.completion_report_file_name || "View attachment"}
              </a>
            )}
            {reportViewTask.approved_by_name && (
              <p className="text-xs text-emerald-600 mt-3">Approved by {reportViewTask.approved_by_name} on {formatDateTime(reportViewTask.approved_date)}</p>
            )}
            {reportViewTask.rejection_reason && (
              <p className="text-xs text-red-500 mt-3">Rejection reason: {reportViewTask.rejection_reason}</p>
            )}

            <div className="mt-5 pt-3 border-t border-slate-200 flex items-center justify-between gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => {
                  const t = reportViewTask;
                  setReportViewTask(null);
                  setFeedbackTask(t);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-blue-50 text-blue-700 hover:bg-blue-100 border border-blue-200 transition-colors"
              >
                <MessageSquare className="w-3.5 h-3.5 text-blue-600" /> Discuss / Send Feedback
                {feedbackCounts[reportViewTask.id] > 0 && (
                  <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-blue-600 text-white font-bold">
                    {feedbackCounts[reportViewTask.id]}
                  </span>
                )}
              </button>
              <Button type="button" variant="outline" size="sm" onClick={() => setReportViewTask(null)}>
                Close
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Task Feedback & Discussion Dialog */}
      {feedbackTask && (
        <TaskFeedbackDialog
          task={feedbackTask}
          currentUser={user}
          currentEmployee={employee}
          onClose={() => {
            setFeedbackTask(null);
            loadFeedbackCounts();
          }}
        />
      )}

      {/* Task Full Details & Action Dialog */}
      {viewTask && (
        <TaskDetailsDialog
          task={viewTask}
          onClose={() => setViewTask(null)}
          currentEmployee={employee}
          currentUser={user}
          departments={departments}
          employees={employees}
          feedbackCounts={feedbackCounts}
          onStartTask={(t) => handleStart(t)}
          onSubmitReport={(t) => setReportTask(t)}
          onApproveTask={(t) => handleApprove(t)}
          onRejectTask={(t) => handleReject(t)}
          onReopenTask={(t) => handleStatusChange(t, "Pending")}
          onEditTask={(t) => openEdit(t)}
          onOpenFeedback={(t) => setFeedbackTask(t)}
          isAdmin={isAdmin}
          isSecretary={isSecretary}
        />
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