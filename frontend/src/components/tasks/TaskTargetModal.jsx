import React, { useState, useEffect } from "react";
import { TaskTargets } from "@/api/entities";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { useToast } from "@/components/ui/use-toast";

export default function TaskTargetModal({ open, onOpenChange, onSaved }) {
  const { toast } = useToast();
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [isGlobalAdmin, setIsGlobalAdmin] = useState(false);
  const [activeSection, setActiveSection] = useState("company");
  const [defaultTarget, setDefaultTarget] = useState("6");
  const [notes, setNotes] = useState("");
  const [departments, setDepartments] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [empSearch, setEmpSearch] = useState("");

  useEffect(() => {
    if (!open) return;
    let mounted = true;
    setLoading(true);
    TaskTargets.get()
      .then((res) => {
        if (!mounted || !res) return;
        setDefaultTarget(String(res.default_monthly_target || 6));
        setNotes(res.notes || "");
        setIsGlobalAdmin(Boolean(res.is_global_admin));
        setDepartments(
          (res.departments || []).map((d) => ({
            ...d,
            input: d.monthly_task_target ? String(d.monthly_task_target) : "",
          }))
        );
        setEmployees(
          (res.employees || []).map((e) => ({
            ...e,
            input: e.monthly_task_target ? String(e.monthly_task_target) : "",
          }))
        );
      })
      .catch((err) => {
        if (!mounted) return;
        toast({
          title: "Error",
          description: err?.message || "Failed to load task target settings.",
          variant: "destructive",
        });
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [open]);

  const handleSave = async (e) => {
    e.preventDefault();
    const parsedDefault = parseInt(defaultTarget, 10);
    if (isGlobalAdmin && (isNaN(parsedDefault) || parsedDefault < 1 || parsedDefault > 500)) {
      toast({
        title: "Invalid Target",
        description: "Company default monthly target must be between 1 and 500 tasks.",
        variant: "destructive",
      });
      return;
    }

    const payload = {
      department_targets: departments.map((d) => ({
        department_id: d.id,
        monthly_task_target: d.input.trim() === "" ? null : parseInt(d.input, 10),
      })),
      employee_targets: employees.map((emp) => ({
        employee_id: emp.id,
        monthly_task_target: emp.input.trim() === "" ? null : parseInt(emp.input, 10),
      })),
    };

    if (isGlobalAdmin) {
      payload.default_monthly_target = parsedDefault;
      payload.notes = notes.trim();
    }

    setSaving(true);
    try {
      const res = await TaskTargets.save(payload);
      toast({
        title: "Task Targets Updated",
        description: res?.message || "Monthly task targets saved successfully.",
      });
      onOpenChange(false);
      if (onSaved) onSaved();
    } catch (err) {
      toast({
        title: "Error",
        description: err?.message || "Failed to save task targets.",
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  };

  const parsedDefaultNum = Math.max(1, parseInt(defaultTarget, 10) || 6);
  const filteredEmployees = employees.filter((e) => {
    const q = empSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      (e.full_name || "").toLowerCase().includes(q) ||
      (e.department_name || "").toLowerCase().includes(q)
    );
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl max-h-[88vh] flex flex-col">
        <DialogHeader>
          <DialogTitle>Monthly Task Performance Targets</DialogTitle>
        </DialogHeader>

        {loading ? (
          <div className="py-10 text-center text-sm text-slate-500">
            Loading target configuration...
          </div>
        ) : (
          <form onSubmit={handleSave} className="space-y-4 flex-1 overflow-y-auto pr-1">
            <p className="text-xs text-slate-500">
              Performance marks (out of 100) are calculated against these monthly task targets:
              <span className="font-medium text-slate-700"> 50 marks</span> for reaching the target count,
              <span className="font-medium text-slate-700"> 30 marks</span> for on-time delivery against target, and
              <span className="font-medium text-slate-700"> 20 marks</span> for completing assigned workload.
            </p>

            {/* Section tabs */}
            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg text-xs">
              {[
                { key: "company", label: "Company Default" },
                { key: "departments", label: `Departments (${departments.length})` },
                { key: "employees", label: `Individual Staff (${employees.length})` },
              ].map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setActiveSection(t.key)}
                  className={`px-3 py-1.5 rounded-md font-medium transition-colors ${
                    activeSection === t.key
                      ? "bg-white text-slate-900 shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {activeSection === "company" && (
              <div className="space-y-4 bg-slate-50 border border-slate-200 rounded-lg p-4">
                <div>
                  <label className="text-xs font-medium text-slate-700">
                    Default Monthly Task Target per Employee
                  </label>
                  <div className="flex items-center gap-3 mt-1.5">
                    <Input
                      type="number"
                      min="1"
                      max="500"
                      required
                      disabled={!isGlobalAdmin}
                      value={defaultTarget}
                      onChange={(e) => setDefaultTarget(e.target.value)}
                      className="w-32 bg-white font-semibold"
                    />
                    <span className="text-xs text-slate-500">
                      tasks / month (Quarterly: {parsedDefaultNum * 3} • Annual: {parsedDefaultNum * 12})
                    </span>
                  </div>
                  {!isGlobalAdmin && (
                    <p className="text-xs text-slate-500 mt-1">
                      Only Executives or Administrators can change the company-wide default. You can customize department or staff overrides in the tabs above.
                    </p>
                  )}
                </div>

                {isGlobalAdmin && (
                  <div>
                    <label className="text-xs font-medium text-slate-700">
                      Policy Notes (Optional)
                    </label>
                    <Input
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="e.g. Minimum 6 completed tasks per staff member each month"
                      className="mt-1 bg-white"
                    />
                  </div>
                )}
              </div>
            )}

            {activeSection === "departments" && (
              <div className="space-y-2">
                <p className="text-xs text-slate-500">
                  Leave blank to inherit the company default ({parsedDefaultNum} tasks/month per staff member).
                </p>
                <div className="border border-slate-200 rounded-lg divide-y divide-slate-200 max-h-72 overflow-y-auto">
                  {departments.map((dept) => (
                    <div
                      key={dept.id}
                      className="p-3 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-900 truncate">
                          {dept.name}
                        </p>
                        <p className="text-xs text-slate-500">
                          Effective: {dept.input ? `${dept.input}` : `${parsedDefaultNum} (default)`} tasks/month per staff
                        </p>
                      </div>
                      <Input
                        type="number"
                        min="1"
                        max="500"
                        placeholder={String(parsedDefaultNum)}
                        value={dept.input}
                        onChange={(e) =>
                          setDepartments((prev) =>
                            prev.map((d) =>
                              d.id === dept.id ? { ...d, input: e.target.value } : d
                            )
                          )
                        }
                        className="w-28 h-8 text-sm text-right"
                      />
                    </div>
                  ))}
                  {departments.length === 0 && (
                    <p className="p-4 text-xs text-slate-500 text-center">No active departments.</p>
                  )}
                </div>
              </div>
            )}

            {activeSection === "employees" && (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs text-slate-500">
                    Leave blank to inherit department or company default.
                  </p>
                  <Input
                    value={empSearch}
                    onChange={(e) => setEmpSearch(e.target.value)}
                    placeholder="Filter staff..."
                    className="w-48 h-8 text-xs"
                  />
                </div>
                <div className="border border-slate-200 rounded-lg divide-y divide-slate-200 max-h-72 overflow-y-auto">
                  {filteredEmployees.map((emp) => {
                    const deptMatch = departments.find((d) => d.id === emp.department_id);
                    const inherited = deptMatch?.input ? parseInt(deptMatch.input, 10) : parsedDefaultNum;
                    return (
                      <div
                        key={emp.id}
                        className="p-3 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-slate-900 truncate">
                            {emp.full_name}
                          </p>
                          <p className="text-xs text-slate-500 truncate">
                            {emp.department_name || emp.role} • Effective:{" "}
                            {emp.input ? emp.input : `${inherited} (inherited)`} tasks/month
                          </p>
                        </div>
                        <Input
                          type="number"
                          min="1"
                          max="500"
                          placeholder={String(inherited)}
                          value={emp.input}
                          onChange={(e) =>
                            setEmployees((prev) =>
                              prev.map((item) =>
                                item.id === emp.id
                                  ? { ...item, input: e.target.value }
                                  : item
                              )
                            )
                          }
                          className="w-28 h-8 text-sm text-right"
                        />
                      </div>
                    );
                  })}
                  {filteredEmployees.length === 0 && (
                    <p className="p-4 text-xs text-slate-500 text-center">No staff found.</p>
                  )}
                </div>
              </div>
            )}

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={saving}
                className="bg-slate-900 hover:bg-slate-800 text-white"
              >
                {saving ? "Saving..." : "Save Targets"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
