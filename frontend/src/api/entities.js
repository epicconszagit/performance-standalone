import { apiClient } from "./client";

/**
 * Replicates the base44 SDK's per-entity shape (list/filter/create/update/delete)
 * so page components that called `base44.entities.X.method(...)` keep working
 * with only their import swapped out.
 */
function makeEntity(path) {
  return {
    list: (sort, limit) => apiClient.get(`/${path}`, { sort, limit }),
    filter: (query = {}) => apiClient.get(`/${path}`, query),
    create: (data) => apiClient.post(`/${path}`, data),
    update: (id, data) => apiClient.patch(`/${path}/${id}`, data),
    delete: (id) => apiClient.delete(`/${path}/${id}`),
    // No realtime push channel in the Flask backend - callers poll instead.
    subscribe: () => () => {},
  };
}

export const ActionItem = makeEntity("action-items");
export const Announcement = makeEntity("announcements");
export const AuditLog = makeEntity("audit-logs");
export const CompanyBranding = makeEntity("company-brandings");
export const Department = {
  ...makeEntity("departments"),
  getMembers: (deptId) => apiClient.get(`/departments/${deptId}/members`),
  addMembers: (deptId, data) => apiClient.post(`/departments/${deptId}/members`, data),
  removeMember: (deptId, empId) => apiClient.delete(`/departments/${deptId}/members/${empId}`),
};
export const Employee = makeEntity("employees");
export const Meeting = makeEntity("meetings");
export const MeetingMinutes = makeEntity("meeting-minutes");
export const Notification = makeEntity("notifications");
export const PerformanceReport = makeEntity("performance-reports");
export const Report = makeEntity("reports");
export const ReportFeedback = makeEntity("report-feedback");
export const Task = makeEntity("tasks");
export const TaskFeedback = makeEntity("task-feedback");
export const TodoItem = makeEntity("todo-items");
export const PerformanceOverview = {
  get: (params) => apiClient.get("/performance/overview", params),
};
export const TaskTargets = {
  get: () => apiClient.get("/performance/task-targets"),
  save: (data) => apiClient.post("/performance/task-targets", data),
};
export const ExecutivePerformance = {
  getOverview: () => apiClient.get("/executive/department-performance"),
  getCompanyBudget: () => apiClient.get("/executive/company-budget"),
  saveCompanyBudget: (data) => apiClient.post("/executive/company-budget", data),
  extractDepartmentalBudgets: (data) => apiClient.post("/executive/extract-departmental-budgets", data),
  updateBudget: (deptId, data) => apiClient.patch(`/executive/departments/${deptId}/budget`, data),
  updateTarget: (deptId, data) => apiClient.patch(`/executive/departments/${deptId}/target`, data),
  listFinancialRecords: (params) => apiClient.get("/executive/financial-records", params),
  createFinancialRecord: (data) => apiClient.post("/executive/financial-records", data),
  updateFinancialRecord: (recordId, data) => apiClient.patch(`/executive/financial-records/${recordId}`, data),
  deleteFinancialRecord: (recordId) => apiClient.delete(`/executive/financial-records/${recordId}`),
};

