import React, { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { ExecutivePerformance } from "@/api/entities";
import { UploadFile } from "@/api/integrations";
import { useToast } from "@/components/ui/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Plus,
  Search,
  Download,
  RefreshCw,
  Pencil,
  Trash2,
  Upload,
  FileText,
  History,
  AlertCircle,
  X,
} from "lucide-react";

const EXPENSE_CATEGORIES = [
  "Operations & Overhead",
  "Payroll & Contractors",
  "Software & Tools",
  "Marketing & Campaigns",
  "Travel & Events",
  "Equipment & Supplies",
  "Other Expense",
];

const INFLOW_CATEGORIES = [
  "Client Retainer",
  "Project Delivery",
  "Consulting Fee",
  "Product Sales",
  "Grant / Funding",
  "Other Inflow",
];

const formatCurrency = (val) => {
  const num = Number(val) || 0;
  const abs = Math.abs(num);
  const hasCents = Math.round(abs * 100) % 100 !== 0;
  const formatted = abs.toLocaleString("en-US", {
    minimumFractionDigits: hasCents ? 2 : 0,
    maximumFractionDigits: 2,
  });
  return num < 0 ? `-$${formatted}` : `$${formatted}`;
};

const formatPercent = (spent, total) => {
  if (!total || total <= 0) return "0%";
  const pct = (spent / total) * 100;
  if (pct > 0 && pct < 0.1) return "<0.1%";
  return `${pct.toFixed(1).replace(/\.0$/, "")}%`;
};

const calcPctStr = (amountVal, poolVal) => {
  const amt = parseFloat(amountVal) || 0;
  const pool = parseFloat(poolVal) || 0;
  if (pool <= 0) return "0";
  return ((amt / pool) * 100).toFixed(1).replace(/\.0$/, "");
};

export default function DepartmentalPerformance() {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const [searchQuery, setSearchQuery] = useState("");

  // Modals
  const [companyBudgetOpen, setCompanyBudgetOpen] = useState(false);
  const [allocateModalOpen, setAllocateModalOpen] = useState(false);
  const [singleDeptBudgetOpen, setSingleDeptBudgetOpen] = useState(false);
  const [recordModalOpen, setRecordModalOpen] = useState(false);
  const [historyModalOpen, setHistoryModalOpen] = useState(false);

  const [selectedDeptId, setSelectedDeptId] = useState(null);
  const [historyFilter, setHistoryFilter] = useState("all");
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [uploadingFile, setUploadingFile] = useState(false);

  // Forms
  const [companyBudgetForm, setCompanyBudgetForm] = useState({
    total_budget: "",
    fiscal_year: String(new Date().getFullYear()),
    title: `FY ${new Date().getFullYear()} Company Budget`,
    notes: "",
    budget_file_url: "",
    budget_file_name: "",
  });

  const [extractTotalBudget, setExtractTotalBudget] = useState("");
  const [extractAllocations, setExtractAllocations] = useState([]);

  const [singleDeptForm, setSingleDeptForm] = useState({
    department_id: "",
    department_name: "",
    current_budget: 0,
    allocated_budget: "",
  });

  const [editingRecordId, setEditingRecordId] = useState(null);
  const [recordForm, setRecordForm] = useState({
    department_id: "",
    record_type: "expense",
    amount: "",
    title: "",
    category: EXPENSE_CATEGORIES[0],
    transaction_date: new Date().toISOString().slice(0, 10),
    notes: "",
  });

  const { data, isLoading, isError, error, isFetching, refetch } = useQuery({
    queryKey: ["executive-department-performance"],
    queryFn: () => ExecutivePerformance.getOverview(),
    staleTime: 15000,
  });

  const {
    data: deptRecordsData,
    isLoading: isLoadingRecords,
    refetch: refetchDeptRecords,
  } = useQuery({
    queryKey: ["executive-dept-records", selectedDeptId],
    queryFn: () =>
      ExecutivePerformance.listFinancialRecords({
        department_id: selectedDeptId,
        limit: 500,
      }),
    enabled: Boolean(historyModalOpen && selectedDeptId),
    staleTime: 5000,
  });

  const companyBudget = data?.company_budget || {};
  const summary = data?.summary || {};
  const departments = data?.departments || [];

  const overallCompanyBudget = Number(
    summary.overall_company_budget ?? companyBudget.total_budget ?? 0
  );
  const totalAllocatedBudget = Number(summary.total_allocated_budget || 0);
  const unallocatedBudget = Number(
    summary.unallocated_budget ?? overallCompanyBudget - totalAllocatedBudget
  );
  const totalExpenses = Number(summary.total_expenses || 0);
  const remainingOverallBudget = Number(
    summary.remaining_overall_budget ?? overallCompanyBudget - totalExpenses
  );
  const remainingAllocatedBudget = Number(
    summary.remaining_allocated_budget ?? totalAllocatedBudget - totalExpenses
  );
  const totalRevenue = Number(summary.total_revenue || 0);

  const invalidateAllBudgetQueries = () => {
    queryClient.invalidateQueries({
      queryKey: ["executive-department-performance"],
    });
    if (selectedDeptId) {
      queryClient.invalidateQueries({
        queryKey: ["executive-dept-records", selectedDeptId],
      });
    }
  };

  // Mutations
  const saveCompanyBudgetMutation = useMutation({
    mutationFn: (payload) => ExecutivePerformance.saveCompanyBudget(payload),
    onSuccess: (res) => {
      toast({
        title: "Saved",
        description: res?.message || "Overall company budget saved.",
      });
      invalidateAllBudgetQueries();
      setCompanyBudgetOpen(false);
    },
    onError: (err) => {
      toast({
        title: "Error",
        description: err?.message || "Failed to save company budget.",
        variant: "destructive",
      });
    },
  });

  const extractBudgetsMutation = useMutation({
    mutationFn: (payload) =>
      ExecutivePerformance.extractDepartmentalBudgets(payload),
    onSuccess: (res) => {
      toast({
        title: "Allocations Saved",
        description: res?.message || "Departmental budgets updated.",
      });
      invalidateAllBudgetQueries();
      setAllocateModalOpen(false);
    },
    onError: (err) => {
      toast({
        title: "Error",
        description: err?.message || "Failed to update departmental budgets.",
        variant: "destructive",
      });
    },
  });

  const updateDeptBudgetMutation = useMutation({
    mutationFn: ({ deptId, payload }) =>
      ExecutivePerformance.updateBudget(deptId, payload),
    onSuccess: (res) => {
      toast({
        title: "Updated",
        description: res?.message || "Department budget updated.",
      });
      invalidateAllBudgetQueries();
      setSingleDeptBudgetOpen(false);
    },
    onError: (err) => {
      toast({
        title: "Error",
        description: err?.message || "Failed to update department budget.",
        variant: "destructive",
      });
    },
  });

  const createRecordMutation = useMutation({
    mutationFn: (payload) => ExecutivePerformance.createFinancialRecord(payload),
    onSuccess: (res) => {
      toast({
        title: "Transaction Recorded",
        description: res?.message || "Transaction saved successfully.",
      });
      invalidateAllBudgetQueries();
      setRecordModalOpen(false);
      setEditingRecordId(null);
    },
    onError: (err) => {
      toast({
        title: "Error",
        description: err?.message || "Failed to save transaction.",
        variant: "destructive",
      });
    },
  });

  const updateRecordMutation = useMutation({
    mutationFn: ({ recordId, payload }) =>
      ExecutivePerformance.updateFinancialRecord(recordId, payload),
    onSuccess: (res) => {
      toast({
        title: "Transaction Updated",
        description: res?.message || "Transaction updated successfully.",
      });
      invalidateAllBudgetQueries();
      setRecordModalOpen(false);
      setEditingRecordId(null);
    },
    onError: (err) => {
      toast({
        title: "Error",
        description: err?.message || "Failed to update transaction.",
        variant: "destructive",
      });
    },
  });

  const deleteRecordMutation = useMutation({
    mutationFn: (recordId) =>
      ExecutivePerformance.deleteFinancialRecord(recordId),
    onSuccess: () => {
      toast({
        title: "Deleted",
        description: "Transaction removed and totals recalculated.",
      });
      setConfirmDeleteId(null);
      invalidateAllBudgetQueries();
    },
    onError: (err) => {
      toast({
        title: "Error",
        description: err?.message || "Failed to delete transaction.",
        variant: "destructive",
      });
    },
  });

  // Handlers
  const openCompanyBudgetModal = () => {
    setCompanyBudgetForm({
      total_budget:
        overallCompanyBudget > 0 ? String(overallCompanyBudget) : "",
      fiscal_year:
        companyBudget.fiscal_year || String(new Date().getFullYear()),
      title:
        companyBudget.title || `FY ${new Date().getFullYear()} Company Budget`,
      notes: companyBudget.notes || "",
      budget_file_url: companyBudget.budget_file_url || "",
      budget_file_name: companyBudget.budget_file_name || "",
    });
    setCompanyBudgetOpen(true);
  };

  const handleFileUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Auto-detect total budget if CSV is uploaded
    if (file.name.toLowerCase().endsWith(".csv")) {
      try {
        const text = await file.text();
        const lines = text
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
        let parsedTotal = 0;
        for (const line of lines) {
          const cols = line
            .split(",")
            .map((c) => c.trim().replace(/^"|"$/g, ""));
          if (cols.length >= 2) {
            const label = cols[0].toLowerCase();
            const num = parseFloat(cols[1].replace(/[$,\s]/g, ""));
            if (
              !isNaN(num) &&
              num > 0 &&
              (label.includes("overall") ||
                label.includes("company") ||
                label.includes("total") ||
                label.includes("master"))
            ) {
              parsedTotal = num;
              break;
            }
          }
        }
        if (parsedTotal > 0) {
          setCompanyBudgetForm((prev) => ({
            ...prev,
            total_budget: String(parsedTotal),
          }));
          toast({
            title: "CSV Detected",
            description: `Detected budget of ${formatCurrency(parsedTotal)} from CSV.`,
          });
        }
      } catch {
        // Proceed with upload even if CSV parsing fails
      }
    }

    try {
      setUploadingFile(true);
      const uploaded = await UploadFile({ file });
      if (uploaded?.file_url) {
        setCompanyBudgetForm((prev) => ({
          ...prev,
          budget_file_url: uploaded.file_url,
          budget_file_name: uploaded.file_name || file.name,
        }));
        toast({
          title: "File Attached",
          description: `Attached "${file.name}". Click Save Budget to apply.`,
        });
      }
    } catch (err) {
      toast({
        title: "Upload Failed",
        description: err?.message || "Could not upload budget file.",
        variant: "destructive",
      });
    } finally {
      setUploadingFile(false);
      e.target.value = "";
    }
  };

  const handleSaveCompanyBudget = (e) => {
    e.preventDefault();
    const num = parseFloat(companyBudgetForm.total_budget);
    if (isNaN(num) || num < 0) {
      toast({
        title: "Invalid Amount",
        description: "Please enter a valid non-negative budget amount.",
        variant: "destructive",
      });
      return;
    }
    saveCompanyBudgetMutation.mutate({
      total_budget: num,
      fiscal_year: companyBudgetForm.fiscal_year,
      title: companyBudgetForm.title,
      notes: companyBudgetForm.notes,
      budget_file_url: companyBudgetForm.budget_file_url,
      budget_file_name: companyBudgetForm.budget_file_name,
    });
  };

  const openAllocateModal = () => {
    const basePool =
      overallCompanyBudget > 0 ? overallCompanyBudget : totalAllocatedBudget;
    const poolStr = basePool > 0 ? String(basePool) : "";
    setExtractTotalBudget(poolStr);
    setExtractAllocations(
      departments.map((d) => {
        const amtStr = d.allocated_budget > 0 ? String(d.allocated_budget) : "0";
        return {
          department_id: d.dept.id,
          department_name: d.dept.name,
          manager_name: d.dept.manager_name,
          allocated_budget: amtStr,
          pct_input: calcPctStr(amtStr, basePool),
          spent: d.total_expenses || 0,
        };
      })
    );
    setAllocateModalOpen(true);
  };

  const handlePoolChange = (newPoolStr) => {
    setExtractTotalBudget(newPoolStr);
    const pool = parseFloat(newPoolStr) || 0;
    setExtractAllocations((prev) =>
      prev.map((row) => ({
        ...row,
        pct_input: calcPctStr(row.allocated_budget, pool),
      }))
    );
  };

  const handleAllocationAmountChange = (deptId, val) => {
    const pool = parseFloat(extractTotalBudget) || 0;
    setExtractAllocations((prev) =>
      prev.map((row) =>
        row.department_id === deptId
          ? {
              ...row,
              allocated_budget: val,
              pct_input: calcPctStr(val, pool),
            }
          : row
      )
    );
  };

  const handleAllocationPctChange = (deptId, pctStr) => {
    const pool = parseFloat(extractTotalBudget) || 0;
    const pct = parseFloat(pctStr);
    setExtractAllocations((prev) =>
      prev.map((row) => {
        if (row.department_id !== deptId) return row;
        if (pctStr === "" || isNaN(pct) || pool <= 0) {
          return {
            ...row,
            pct_input: pctStr,
            allocated_budget: pctStr === "" ? "0" : row.allocated_budget,
          };
        }
        const amount = Math.round(((pool * pct) / 100) * 100) / 100;
        return {
          ...row,
          pct_input: pctStr,
          allocated_budget: String(amount),
        };
      })
    );
  };

  const handleDistributeEqually = () => {
    const pool = parseFloat(extractTotalBudget) || 0;
    if (pool <= 0 || extractAllocations.length === 0) {
      toast({
        title: "Company Budget Required",
        description: "Enter an overall company budget greater than $0 first.",
        variant: "destructive",
      });
      return;
    }
    const count = extractAllocations.length;
    const baseCents = Math.floor((pool * 100) / count);
    const totalCents = Math.round(pool * 100);
    setExtractAllocations((prev) =>
      prev.map((row, idx) => {
        const cents =
          idx === 0 ? totalCents - baseCents * (count - 1) : baseCents;
        const amt = (cents / 100).toFixed(cents % 100 === 0 ? 0 : 2);
        return {
          ...row,
          allocated_budget: amt,
          pct_input: calcPctStr(amt, pool),
        };
      })
    );
  };

  const handleClearAllocations = () => {
    setExtractAllocations((prev) =>
      prev.map((row) => ({
        ...row,
        allocated_budget: "0",
        pct_input: "0",
      }))
    );
  };

  const handleSaveAllocations = (e) => {
    e.preventDefault();
    const pool = parseFloat(extractTotalBudget);
    if (extractTotalBudget !== "" && (isNaN(pool) || pool < 0)) {
      toast({
        title: "Invalid Company Budget",
        description: "Overall company budget must be a valid non-negative number.",
        variant: "destructive",
      });
      return;
    }
    const hasNegative = extractAllocations.some(
      (r) => parseFloat(r.allocated_budget) < 0
    );
    if (hasNegative) {
      toast({
        title: "Invalid Allocation",
        description: "Department budgets cannot be negative.",
        variant: "destructive",
      });
      return;
    }
    const payload = {
      allocations: extractAllocations.map((r) => ({
        department_id: r.department_id,
        allocated_budget: parseFloat(r.allocated_budget) || 0,
      })),
    };
    if (!isNaN(pool) && pool >= 0) {
      payload.overall_budget = pool;
    }
    extractBudgetsMutation.mutate(payload);
  };

  const openSingleDeptBudgetModal = (item) => {
    setSingleDeptForm({
      department_id: item.dept.id,
      department_name: item.dept.name,
      current_budget: Number(item.allocated_budget || 0),
      allocated_budget:
        item.allocated_budget > 0 ? String(item.allocated_budget) : "0",
    });
    setSingleDeptBudgetOpen(true);
  };

  const handleSaveSingleDeptBudget = (e) => {
    e.preventDefault();
    const num = parseFloat(singleDeptForm.allocated_budget);
    if (isNaN(num) || num < 0) {
      toast({
        title: "Invalid Budget",
        description: "Please enter a valid non-negative budget amount.",
        variant: "destructive",
      });
      return;
    }
    updateDeptBudgetMutation.mutate({
      deptId: singleDeptForm.department_id,
      payload: { allocated_budget: num },
    });
  };

  const openRecordModal = (deptId = "", defaultType = "expense") => {
    const targetDeptId = deptId || departments[0]?.dept?.id || "";
    setEditingRecordId(null);
    setRecordForm({
      department_id: targetDeptId,
      record_type: defaultType,
      amount: "",
      title: "",
      category:
        defaultType === "expense"
          ? EXPENSE_CATEGORIES[0]
          : INFLOW_CATEGORIES[0],
      transaction_date: new Date().toISOString().slice(0, 10),
      notes: "",
    });
    setRecordModalOpen(true);
  };

  const openEditRecordModal = (rec) => {
    const type = rec.record_type === "revenue" ? "revenue" : "expense";
    setEditingRecordId(rec.id);
    setRecordForm({
      department_id: rec.department_id || selectedDeptId || "",
      record_type: type,
      amount: String(rec.amount ?? ""),
      title: rec.title || "",
      category:
        rec.category ||
        (type === "expense" ? EXPENSE_CATEGORIES[0] : INFLOW_CATEGORIES[0]),
      transaction_date:
        rec.transaction_date || new Date().toISOString().slice(0, 10),
      notes: rec.notes || "",
    });
    setRecordModalOpen(true);
  };

  const handleSubmitRecord = (e) => {
    e.preventDefault();
    const amountNum = parseFloat(recordForm.amount);
    if (!recordForm.department_id) {
      toast({
        title: "Department Required",
        description: "Please select a department.",
        variant: "destructive",
      });
      return;
    }
    if (isNaN(amountNum) || amountNum <= 0) {
      toast({
        title: "Invalid Amount",
        description: "Amount must be greater than $0.",
        variant: "destructive",
      });
      return;
    }
    if (!recordForm.title.trim()) {
      toast({
        title: "Description Required",
        description: "Please enter a description for this transaction.",
        variant: "destructive",
      });
      return;
    }

    const payload = {
      department_id: recordForm.department_id,
      record_type: recordForm.record_type,
      amount: amountNum,
      title: recordForm.title.trim(),
      category: recordForm.category,
      transaction_date: recordForm.transaction_date,
      notes: recordForm.notes.trim(),
    };

    if (editingRecordId) {
      updateRecordMutation.mutate({ recordId: editingRecordId, payload });
    } else {
      createRecordMutation.mutate(payload);
    }
  };

  const openHistoryModal = (item) => {
    setSelectedDeptId(item.dept.id);
    setHistoryFilter("all");
    setConfirmDeleteId(null);
    setHistoryModalOpen(true);
  };

  const handleExportCSV = () => {
    if (!departments.length) {
      toast({
        title: "Nothing to Export",
        description: "There are no department budgets to export.",
      });
      return;
    }
    const headers = [
      "Department",
      "Manager",
      "Allocated Budget ($)",
      "Share of Company Budget (%)",
      "Spent / Expenses ($)",
      "Remaining Budget ($)",
      "Inflow / Revenue ($)",
      "Net Contribution ($)",
    ];
    const rows = [
      [
        `"OVERALL COMPANY BUDGET"`,
        `"-"`,
        overallCompanyBudget,
        100,
        totalExpenses,
        remainingOverallBudget,
        totalRevenue,
        (totalRevenue - totalExpenses).toFixed(2),
      ],
      [
        `"UNALLOCATED BALANCE"`,
        `"-"`,
        unallocatedBudget,
        overallCompanyBudget > 0
          ? ((unallocatedBudget / overallCompanyBudget) * 100).toFixed(1)
          : 0,
        0,
        unallocatedBudget,
        0,
        0,
      ],
      ...departments.map((d) => [
        `"${(d.dept.name || "").replace(/"/g, '""')}"`,
        `"${(d.dept.manager_name || "Unassigned").replace(/"/g, '""')}"`,
        d.allocated_budget,
        d.share_of_company_budget_pct,
        d.total_expenses,
        d.remaining_budget,
        d.total_revenue,
        d.net_contribution,
      ]),
    ];
    const csv = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `company_budget_tracker_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast({
      title: "CSV Exported",
      description: "Downloaded budget & spending report.",
    });
  };

  // Filtered departments
  const filteredDepartments = departments.filter((d) => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      (d.dept.name || "").toLowerCase().includes(q) ||
      (d.dept.manager_name || "").toLowerCase().includes(q)
    );
  });

  // Table totals for visible rows
  const tableAllocatedSum = filteredDepartments.reduce(
    (acc, d) => acc + Number(d.allocated_budget || 0),
    0
  );
  const tableExpensesSum = filteredDepartments.reduce(
    (acc, d) => acc + Number(d.total_expenses || 0),
    0
  );
  const tableRemainingSum = filteredDepartments.reduce(
    (acc, d) => acc + Number(d.remaining_budget || 0),
    0
  );
  const tableInflowSum = filteredDepartments.reduce(
    (acc, d) => acc + Number(d.total_revenue || 0),
    0
  );

  // Live totals inside Allocate modal
  const modalPool = parseFloat(extractTotalBudget) || 0;
  const modalAllocatedSum = extractAllocations.reduce(
    (acc, r) => acc + (parseFloat(r.allocated_budget) || 0),
    0
  );
  const modalRemaining = Math.round((modalPool - modalAllocatedSum) * 100) / 100;

  // Live preview inside Edit Single Dept modal
  const singleNewVal = parseFloat(singleDeptForm.allocated_budget);
  const singleProjectedUnallocated = !isNaN(singleNewVal)
    ? Math.round(
        (unallocatedBudget + singleDeptForm.current_budget - singleNewVal) * 100
      ) / 100
    : unallocatedBudget;

  // Fresh department object & records for History modal
  const activeHistoryDept = selectedDeptId
    ? departments.find((d) => d.dept.id === selectedDeptId) || null
    : null;
  const allHistoryRecords =
    deptRecordsData?.records || activeHistoryDept?.recent_records || [];
  const filteredHistoryRecords = allHistoryRecords.filter((rec) => {
    if (historyFilter === "expense") return rec.record_type === "expense";
    if (historyFilter === "revenue") return rec.record_type === "revenue";
    return true;
  });

  // Categories list for Record modal (include current category if custom)
  const baseCategories =
    recordForm.record_type === "expense"
      ? EXPENSE_CATEGORIES
      : INFLOW_CATEGORIES;
  const recordCategories =
    recordForm.category && !baseCategories.includes(recordForm.category)
      ? [recordForm.category, ...baseCategories]
      : baseCategories;

  const isSavingRecord =
    createRecordMutation.isPending || updateRecordMutation.isPending;

  return (
    <div className="space-y-6 pb-24">
      {/* Top Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-heading font-bold text-slate-900">
            Executive Budget Tracker
          </h1>
          <div className="flex flex-wrap items-center gap-3 mt-1">
            <p className="text-sm text-slate-500">
              Set the overall company budget, allocate department budgets, and
              track spending &amp; inflows.
            </p>
            {companyBudget.budget_file_url && (
              <a
                href={companyBudget.budget_file_url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 underline hover:text-slate-900"
              >
                <FileText className="w-3.5 h-3.5" />
                {companyBudget.budget_file_name || "View Budget File"}
              </a>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            onClick={openCompanyBudgetModal}
            className="bg-slate-900 hover:bg-slate-800 text-white"
          >
            Set Company Budget
          </Button>
          <Button
            variant="outline"
            onClick={openAllocateModal}
            disabled={departments.length === 0}
          >
            Allocate to Departments
          </Button>
          <Button
            variant="outline"
            onClick={() => openRecordModal("", "expense")}
            disabled={departments.length === 0}
          >
            <Plus className="w-4 h-4 mr-1.5" />
            Record Transaction
          </Button>
          <Button
            variant="outline"
            size="icon"
            onClick={handleExportCSV}
            title="Export CSV"
          >
            <Download className="w-4 h-4" />
          </Button>
          <Button
            variant="outline"
            size="icon"
            onClick={() => {
              refetch();
              if (historyModalOpen && selectedDeptId) refetchDeptRecords();
            }}
            title="Refresh"
          >
            <RefreshCw
              className={`w-4 h-4 ${isFetching ? "animate-spin" : ""}`}
            />
          </Button>
        </div>
      </div>

      {/* Error State */}
      {isError && (
        <div className="bg-white rounded-xl border border-red-200 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Could not load budget data
              </h2>
              <p className="text-xs text-slate-600 mt-1">
                {error?.message ||
                  "An error occurred while loading the Executive Budget Tracker."}
              </p>
            </div>
          </div>
          <Button variant="outline" size="sm" onClick={() => refetch()}>
            Try Again
          </Button>
        </div>
      )}

      {/* Summary Cards */}
      {!isError && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white rounded-xl border border-slate-200 p-4">
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium text-slate-500 uppercase tracking-wide">
                Overall Company Budget
              </p>
              <button
                type="button"
                onClick={openCompanyBudgetModal}
                className="text-xs text-slate-400 hover:text-slate-700 p-1 -mr-1 rounded"
                title="Edit Company Budget"
              >
                <Pencil className="w-3.5 h-3.5" />
              </button>
            </div>
            <p className="text-2xl font-bold text-slate-900 mt-2">
              {formatCurrency(overallCompanyBudget)}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              Allocated to Depts: {formatCurrency(totalAllocatedBudget)} (
              {formatPercent(totalAllocatedBudget, overallCompanyBudget)})
            </p>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-4">
            <p className="text-xs font-medium text-slate-500 uppercase tracking-wide">
              Unallocated Balance
            </p>
            <p
              className={`text-2xl font-bold mt-2 ${
                unallocatedBudget < 0 ? "text-red-600" : "text-slate-900"
              }`}
            >
              {formatCurrency(unallocatedBudget)}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              {unallocatedBudget < 0
                ? "Department allocations exceed company budget"
                : "Available to allocate"}
            </p>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-4">
            <p className="text-xs font-medium text-slate-500 uppercase tracking-wide">
              Total Spent (Expenses)
            </p>
            <p className="text-2xl font-bold text-slate-900 mt-2">
              {formatCurrency(totalExpenses)}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              {formatPercent(totalExpenses, overallCompanyBudget)} of company
              budget spent
            </p>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-4">
            <p className="text-xs font-medium text-slate-500 uppercase tracking-wide">
              Remaining Budget
            </p>
            <p
              className={`text-2xl font-bold mt-2 ${
                remainingOverallBudget < 0 ? "text-red-600" : "text-slate-900"
              }`}
            >
              {formatCurrency(remainingOverallBudget)}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              Total Inflow: {formatCurrency(totalRevenue)}
            </p>
          </div>
        </div>
      )}

      {/* Department Budgets & Spending Table */}
      {!isError && (
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Department Budgets &amp; Spending
              </h2>
              <p className="text-xs text-slate-500">
                {departments.length}{" "}
                {departments.length === 1 ? "department" : "departments"}
              </p>
            </div>

            <div className="relative w-full sm:w-64">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search department or manager..."
                className="pl-9 h-9 text-sm"
              />
            </div>
          </div>

          {isLoading ? (
            <div className="p-8 text-center text-sm text-slate-500">
              Loading budget data...
            </div>
          ) : filteredDepartments.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              {departments.length === 0
                ? "No active departments found. Add departments in Settings first."
                : "No departments match your search."}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 text-xs uppercase text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3 font-medium">Department</th>
                    <th className="px-4 py-3 font-medium">Allocated Budget</th>
                    <th className="px-4 py-3 font-medium">Spent (Expenses)</th>
                    <th className="px-4 py-3 font-medium">Remaining</th>
                    <th className="px-4 py-3 font-medium">Inflow</th>
                    <th className="px-4 py-3 font-medium text-right">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredDepartments.map((item) => {
                    const dept = item.dept;
                    const isOver = item.remaining_budget < 0;
                    const utilPct = Math.min(
                      100,
                      Math.round(item.budget_utilization_pct || 0)
                    );

                    return (
                      <tr
                        key={dept.id}
                        className="hover:bg-slate-50/70 transition-colors"
                      >
                        <td className="px-4 py-3.5">
                          <div className="font-medium text-slate-900">
                            {dept.name}
                          </div>
                          <div className="text-xs text-slate-500">
                            Manager: {dept.manager_name || "Unassigned"}
                          </div>
                        </td>

                        <td className="px-4 py-3.5">
                          <div className="font-semibold text-slate-900">
                            {formatCurrency(item.allocated_budget)}
                          </div>
                          {overallCompanyBudget > 0 && (
                            <div className="text-xs text-slate-500">
                              {formatPercent(
                                item.allocated_budget,
                                overallCompanyBudget
                              )}{" "}
                              of company budget
                            </div>
                          )}
                        </td>

                        <td className="px-4 py-3.5">
                          <div className="font-medium text-slate-900">
                            {formatCurrency(item.total_expenses)}
                          </div>
                          {item.allocated_budget > 0 && (
                            <div className="flex items-center gap-2 mt-1.5">
                              <div className="w-24 bg-slate-100 h-1.5 rounded-full overflow-hidden">
                                <div
                                  className={`h-full rounded-full ${
                                    isOver ? "bg-red-600" : "bg-slate-700"
                                  }`}
                                  style={{ width: `${utilPct}%` }}
                                />
                              </div>
                              <span className="text-[11px] text-slate-500">
                                {formatPercent(
                                  item.total_expenses,
                                  item.allocated_budget
                                )}
                              </span>
                            </div>
                          )}
                        </td>

                        <td className="px-4 py-3.5">
                          <span
                            className={`font-medium ${
                              isOver ? "text-red-600" : "text-slate-900"
                            }`}
                          >
                            {item.allocated_budget > 0 ||
                            item.total_expenses > 0
                              ? formatCurrency(item.remaining_budget)
                              : "—"}
                          </span>
                        </td>

                        <td className="px-4 py-3.5 font-medium text-slate-700">
                          {formatCurrency(item.total_revenue)}
                        </td>

                        <td className="px-4 py-3.5 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-8 text-xs"
                              onClick={() => openSingleDeptBudgetModal(item)}
                            >
                              Edit Budget
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-8 text-xs"
                              onClick={() =>
                                openRecordModal(dept.id, "expense")
                              }
                            >
                              Record
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-8 px-2 text-xs text-slate-600"
                              onClick={() => openHistoryModal(item)}
                              title="View Transactions"
                            >
                              <History className="w-3.5 h-3.5 mr-1" />
                              {item.total_transactions_count || 0}
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot className="bg-slate-50 border-t border-slate-200 font-semibold text-slate-900">
                  <tr>
                    <td className="px-4 py-3 text-xs uppercase tracking-wide text-slate-600">
                      Total ({filteredDepartments.length}{" "}
                      {filteredDepartments.length === 1
                        ? "department"
                        : "departments"}
                      )
                    </td>
                    <td className="px-4 py-3">
                      {formatCurrency(tableAllocatedSum)}
                    </td>
                    <td className="px-4 py-3">
                      {formatCurrency(tableExpensesSum)}
                    </td>
                    <td
                      className={`px-4 py-3 ${
                        tableRemainingSum < 0 ? "text-red-600" : ""
                      }`}
                    >
                      {formatCurrency(tableRemainingSum)}
                    </td>
                    <td className="px-4 py-3">
                      {formatCurrency(tableInflowSum)}
                    </td>
                    <td className="px-4 py-3 text-right text-xs font-normal text-slate-500">
                      Net: {formatCurrency(tableInflowSum - tableExpensesSum)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </div>
      )}

      {/* MODAL 1: Set / Upload Overall Company Budget */}
      <Dialog open={companyBudgetOpen} onOpenChange={setCompanyBudgetOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Set Overall Company Budget</DialogTitle>
          </DialogHeader>

          <form onSubmit={handleSaveCompanyBudget} className="space-y-4">
            <div className="grid grid-cols-3 gap-3">
              <div className="col-span-2">
                <label className="text-xs font-medium text-slate-700">
                  Budget Title
                </label>
                <Input
                  value={companyBudgetForm.title}
                  onChange={(e) =>
                    setCompanyBudgetForm({
                      ...companyBudgetForm,
                      title: e.target.value,
                    })
                  }
                  placeholder="FY 2026 Company Budget"
                  className="mt-1"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-700">
                  Fiscal Year
                </label>
                <Input
                  value={companyBudgetForm.fiscal_year}
                  onChange={(e) =>
                    setCompanyBudgetForm({
                      ...companyBudgetForm,
                      fiscal_year: e.target.value,
                    })
                  }
                  placeholder="2026"
                  className="mt-1"
                />
              </div>
            </div>

            <div>
              <label className="text-xs font-medium text-slate-700">
                Overall Company Budget ($)
              </label>
              <Input
                type="number"
                step="any"
                min="0"
                required
                value={companyBudgetForm.total_budget}
                onChange={(e) =>
                  setCompanyBudgetForm({
                    ...companyBudgetForm,
                    total_budget: e.target.value,
                  })
                }
                placeholder="e.g. 1000000"
                className="mt-1 text-base font-semibold"
              />
              {totalAllocatedBudget > 0 && (
                <p className="text-xs text-slate-500 mt-1">
                  Currently allocated across departments:{" "}
                  {formatCurrency(totalAllocatedBudget)}
                </p>
              )}
            </div>

            <div>
              <label className="text-xs font-medium text-slate-700 block mb-1">
                Upload Budget File (Optional CSV, Excel, or PDF)
              </label>
              <div className="flex items-center gap-2">
                <label className="flex-1 flex items-center justify-center gap-2 px-3 py-2.5 border border-dashed border-slate-300 rounded-lg text-xs text-slate-600 cursor-pointer hover:bg-slate-50">
                  <Upload className="w-4 h-4 text-slate-500 shrink-0" />
                  <span className="truncate">
                    {uploadingFile
                      ? "Uploading..."
                      : companyBudgetForm.budget_file_name ||
                        "Choose file to attach"}
                  </span>
                  <input
                    type="file"
                    accept=".csv,.xlsx,.xls,.pdf,.doc,.docx"
                    onChange={handleFileUpload}
                    disabled={uploadingFile}
                    className="hidden"
                  />
                </label>
                {companyBudgetForm.budget_file_url && !uploadingFile && (
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    className="h-9 w-9 shrink-0"
                    title="Remove attached file"
                    onClick={() =>
                      setCompanyBudgetForm((prev) => ({
                        ...prev,
                        budget_file_url: "",
                        budget_file_name: "",
                      }))
                    }
                  >
                    <X className="w-4 h-4" />
                  </Button>
                )}
              </div>
            </div>

            <div>
              <label className="text-xs font-medium text-slate-700">
                Notes (Optional)
              </label>
              <Input
                value={companyBudgetForm.notes}
                onChange={(e) =>
                  setCompanyBudgetForm({
                    ...companyBudgetForm,
                    notes: e.target.value,
                  })
                }
                placeholder="Optional notes"
                className="mt-1"
              />
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setCompanyBudgetOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={saveCompanyBudgetMutation.isPending || uploadingFile}
                className="bg-slate-900 hover:bg-slate-800 text-white"
              >
                {saveCompanyBudgetMutation.isPending
                  ? "Saving..."
                  : "Save Budget"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* MODAL 2: Allocate Departmental Budgets from Overall Budget */}
      <Dialog open={allocateModalOpen} onOpenChange={setAllocateModalOpen}>
        <DialogContent className="sm:max-w-2xl max-h-[90vh] flex flex-col">
          <DialogHeader>
            <DialogTitle>Allocate Department Budgets</DialogTitle>
          </DialogHeader>

          <form
            onSubmit={handleSaveAllocations}
            className="space-y-4 flex-1 overflow-y-auto pr-1"
          >
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50 p-3.5 rounded-lg border border-slate-200">
              <div>
                <label className="text-xs font-medium text-slate-500">
                  Overall Company Budget ($)
                </label>
                <Input
                  type="number"
                  step="any"
                  min="0"
                  value={extractTotalBudget}
                  onChange={(e) => handlePoolChange(e.target.value)}
                  placeholder="Enter total budget"
                  className="mt-1 h-8 bg-white font-semibold"
                />
              </div>
              <div>
                <p className="text-xs font-medium text-slate-500">
                  Allocated to Departments
                </p>
                <p className="text-lg font-bold text-slate-900 mt-1.5">
                  {formatCurrency(modalAllocatedSum)}
                </p>
              </div>
              <div>
                <p className="text-xs font-medium text-slate-500">
                  Unallocated Balance
                </p>
                <p
                  className={`text-lg font-bold mt-1.5 ${
                    modalRemaining < 0 ? "text-red-600" : "text-slate-900"
                  }`}
                >
                  {formatCurrency(modalRemaining)}
                </p>
              </div>
            </div>

            {modalRemaining < 0 && (
              <div className="flex items-center gap-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>
                  Allocated department budgets exceed the overall company budget
                  by {formatCurrency(Math.abs(modalRemaining))}.
                </span>
              </div>
            )}

            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-600">
                Enter each department&apos;s share (% or $):
              </span>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 text-xs"
                  onClick={handleDistributeEqually}
                >
                  Split Equally
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 text-xs text-slate-500"
                  onClick={handleClearAllocations}
                >
                  Reset
                </Button>
              </div>
            </div>

            <div className="border border-slate-200 rounded-lg divide-y divide-slate-200 max-h-72 overflow-y-auto">
              {extractAllocations.map((row) => (
                <div
                  key={row.department_id}
                  className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div>
                    <p className="text-sm font-medium text-slate-900">
                      {row.department_name}
                    </p>
                    <p className="text-xs text-slate-500">
                      Spent so far: {formatCurrency(row.spent)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="w-20">
                      <Input
                        type="number"
                        step="0.1"
                        min="0"
                        max="100"
                        disabled={modalPool <= 0}
                        value={row.pct_input}
                        onChange={(e) =>
                          handleAllocationPctChange(
                            row.department_id,
                            e.target.value
                          )
                        }
                        className="h-8 text-xs text-right"
                        title="Percentage of overall company budget"
                      />
                    </div>
                    <span className="text-xs text-slate-400">%</span>
                    <div className="w-36">
                      <Input
                        type="number"
                        step="any"
                        min="0"
                        value={row.allocated_budget}
                        onChange={(e) =>
                          handleAllocationAmountChange(
                            row.department_id,
                            e.target.value
                          )
                        }
                        placeholder="0"
                        className="h-8 text-sm font-medium"
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setAllocateModalOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={extractBudgetsMutation.isPending}
                className="bg-slate-900 hover:bg-slate-800 text-white"
              >
                {extractBudgetsMutation.isPending
                  ? "Saving..."
                  : "Save Allocations"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* MODAL 3: Edit Single Department Budget */}
      <Dialog
        open={singleDeptBudgetOpen}
        onOpenChange={setSingleDeptBudgetOpen}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>
              Edit Budget — {singleDeptForm.department_name}
            </DialogTitle>
          </DialogHeader>

          <form onSubmit={handleSaveSingleDeptBudget} className="space-y-4">
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-500">Overall Company Budget:</span>
                <span className="font-semibold text-slate-900">
                  {formatCurrency(overallCompanyBudget)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">
                  Projected Unallocated Balance:
                </span>
                <span
                  className={`font-semibold ${
                    singleProjectedUnallocated < 0
                      ? "text-red-600"
                      : "text-slate-900"
                  }`}
                >
                  {formatCurrency(singleProjectedUnallocated)}
                </span>
              </div>
            </div>

            <div>
              <label className="text-xs font-medium text-slate-700">
                Allocated Department Budget ($)
              </label>
              <Input
                type="number"
                step="any"
                min="0"
                required
                value={singleDeptForm.allocated_budget}
                onChange={(e) =>
                  setSingleDeptForm({
                    ...singleDeptForm,
                    allocated_budget: e.target.value,
                  })
                }
                placeholder="e.g. 50000"
                className="mt-1 font-semibold"
              />
            </div>

            {singleProjectedUnallocated < 0 && (
              <p className="text-xs text-red-600">
                Note: This amount exceeds the remaining unallocated company
                budget by {formatCurrency(Math.abs(singleProjectedUnallocated))}.
              </p>
            )}

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setSingleDeptBudgetOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={updateDeptBudgetMutation.isPending}
                className="bg-slate-900 hover:bg-slate-800 text-white"
              >
                {updateDeptBudgetMutation.isPending ? "Saving..." : "Save"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* MODAL 4: Record or Edit Expense / Inflow */}
      <Dialog
        open={recordModalOpen}
        onOpenChange={(open) => {
          setRecordModalOpen(open);
          if (!open) setEditingRecordId(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {editingRecordId ? "Edit Transaction" : "Record Transaction"}
            </DialogTitle>
          </DialogHeader>

          <form onSubmit={handleSubmitRecord} className="space-y-4">
            <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() =>
                  setRecordForm({
                    ...recordForm,
                    record_type: "expense",
                    category: EXPENSE_CATEGORIES.includes(recordForm.category)
                      ? recordForm.category
                      : EXPENSE_CATEGORIES[0],
                  })
                }
                className={`py-1.5 text-xs font-medium rounded-md transition-colors ${
                  recordForm.record_type === "expense"
                    ? "bg-white text-slate-900 shadow-sm"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Expense (Spending)
              </button>
              <button
                type="button"
                onClick={() =>
                  setRecordForm({
                    ...recordForm,
                    record_type: "revenue",
                    category: INFLOW_CATEGORIES.includes(recordForm.category)
                      ? recordForm.category
                      : INFLOW_CATEGORIES[0],
                  })
                }
                className={`py-1.5 text-xs font-medium rounded-md transition-colors ${
                  recordForm.record_type === "revenue"
                    ? "bg-white text-slate-900 shadow-sm"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Inflow (Revenue)
              </button>
            </div>

            <div>
              <label className="text-xs font-medium text-slate-700">
                Department
              </label>
              <Select
                value={recordForm.department_id}
                onValueChange={(val) =>
                  setRecordForm({ ...recordForm, department_id: val })
                }
              >
                <SelectTrigger className="mt-1">
                  <SelectValue placeholder="Select department" />
                </SelectTrigger>
                <SelectContent>
                  {departments.map((d) => (
                    <SelectItem key={d.dept.id} value={d.dept.id}>
                      {d.dept.name} (Budget:{" "}
                      {formatCurrency(d.allocated_budget)})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-medium text-slate-700">
                  Amount ($)
                </label>
                <Input
                  type="number"
                  step="any"
                  min="0.01"
                  required
                  value={recordForm.amount}
                  onChange={(e) =>
                    setRecordForm({ ...recordForm, amount: e.target.value })
                  }
                  placeholder="0.00"
                  className="mt-1 font-semibold"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-700">
                  Date
                </label>
                <Input
                  type="date"
                  required
                  value={recordForm.transaction_date}
                  onChange={(e) =>
                    setRecordForm({
                      ...recordForm,
                      transaction_date: e.target.value,
                    })
                  }
                  className="mt-1"
                />
              </div>
            </div>

            <div>
              <label className="text-xs font-medium text-slate-700">
                Description
              </label>
              <Input
                required
                value={recordForm.title}
                onChange={(e) =>
                  setRecordForm({ ...recordForm, title: e.target.value })
                }
                placeholder={
                  recordForm.record_type === "expense"
                    ? "e.g. Software subscription"
                    : "e.g. Client retainer payment"
                }
                className="mt-1"
              />
            </div>

            <div>
              <label className="text-xs font-medium text-slate-700">
                Category
              </label>
              <Select
                value={recordForm.category}
                onValueChange={(val) =>
                  setRecordForm({ ...recordForm, category: val })
                }
              >
                <SelectTrigger className="mt-1">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {recordCategories.map((cat) => (
                    <SelectItem key={cat} value={cat}>
                      {cat}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div>
              <label className="text-xs font-medium text-slate-700">
                Notes / Reference (Optional)
              </label>
              <Input
                value={recordForm.notes}
                onChange={(e) =>
                  setRecordForm({ ...recordForm, notes: e.target.value })
                }
                placeholder="e.g. Invoice #1042 or vendor name"
                className="mt-1"
              />
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setRecordModalOpen(false);
                  setEditingRecordId(null);
                }}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={isSavingRecord}
                className="bg-slate-900 hover:bg-slate-800 text-white"
              >
                {isSavingRecord
                  ? "Saving..."
                  : editingRecordId
                  ? "Update Transaction"
                  : recordForm.record_type === "expense"
                  ? "Save Expense"
                  : "Save Inflow"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* MODAL 5: Department Transaction History */}
      <Dialog
        open={historyModalOpen}
        onOpenChange={(open) => {
          setHistoryModalOpen(open);
          if (!open) setConfirmDeleteId(null);
        }}
      >
        <DialogContent className="sm:max-w-2xl max-h-[88vh] flex flex-col">
          <DialogHeader>
            <DialogTitle>
              {activeHistoryDept?.dept?.name} — Transactions
            </DialogTitle>
          </DialogHeader>

          {activeHistoryDept && (
            <div className="space-y-4 flex-1 overflow-y-auto pr-1">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 p-3 rounded-lg border border-slate-200 text-xs">
                <div>
                  <span className="text-slate-500">Allocated Budget</span>
                  <p className="text-sm font-bold text-slate-900 mt-0.5">
                    {formatCurrency(activeHistoryDept.allocated_budget)}
                  </p>
                </div>
                <div>
                  <span className="text-slate-500">Spent (Expenses)</span>
                  <p className="text-sm font-bold text-slate-900 mt-0.5">
                    {formatCurrency(activeHistoryDept.total_expenses)}
                  </p>
                </div>
                <div>
                  <span className="text-slate-500">Remaining</span>
                  <p
                    className={`text-sm font-bold mt-0.5 ${
                      activeHistoryDept.remaining_budget < 0
                        ? "text-red-600"
                        : "text-slate-900"
                    }`}
                  >
                    {formatCurrency(activeHistoryDept.remaining_budget)}
                  </p>
                </div>
                <div>
                  <span className="text-slate-500">Inflow (Revenue)</span>
                  <p className="text-sm font-bold text-slate-900 mt-0.5">
                    {formatCurrency(activeHistoryDept.total_revenue)}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg text-xs">
                  {[
                    { key: "all", label: `All (${allHistoryRecords.length})` },
                    {
                      key: "expense",
                      label: `Expenses (${
                        allHistoryRecords.filter(
                          (r) => r.record_type === "expense"
                        ).length
                      })`,
                    },
                    {
                      key: "revenue",
                      label: `Inflows (${
                        allHistoryRecords.filter(
                          (r) => r.record_type === "revenue"
                        ).length
                      })`,
                    },
                  ].map((tab) => (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => setHistoryFilter(tab.key)}
                      className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                        historyFilter === tab.key
                          ? "bg-white text-slate-900 shadow-xs"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1.5">
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 text-xs"
                    onClick={() =>
                      openRecordModal(activeHistoryDept.dept.id, "expense")
                    }
                  >
                    + Expense
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 text-xs"
                    onClick={() =>
                      openRecordModal(activeHistoryDept.dept.id, "revenue")
                    }
                  >
                    + Inflow
                  </Button>
                </div>
              </div>

              {isLoadingRecords ? (
                <p className="text-sm text-slate-500 text-center py-6">
                  Loading transactions...
                </p>
              ) : filteredHistoryRecords.length === 0 ? (
                <p className="text-sm text-slate-500 text-center py-6">
                  No matching transactions recorded for this department yet.
                </p>
              ) : (
                <div className="border border-slate-200 rounded-lg divide-y divide-slate-200">
                  {filteredHistoryRecords.map((rec) => (
                    <div
                      key={rec.id}
                      className="p-3 flex items-start justify-between gap-3 text-sm"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-slate-900">
                            {rec.title}
                          </span>
                          <Badge
                            variant="outline"
                            className={`text-[10px] font-medium ${
                              rec.record_type === "revenue"
                                ? "border-emerald-200 text-emerald-700 bg-emerald-50"
                                : "border-slate-200 text-slate-600 bg-slate-50"
                            }`}
                          >
                            {rec.record_type === "expense"
                              ? "Expense"
                              : "Inflow"}
                          </Badge>
                        </div>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {rec.category} • {rec.transaction_date}
                          {rec.recorded_by_name
                            ? ` • By ${rec.recorded_by_name}`
                            : ""}
                        </p>
                        {rec.notes && (
                          <p className="text-xs text-slate-500 mt-1">
                            {rec.notes}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className={`font-semibold ${
                            rec.record_type === "revenue"
                              ? "text-emerald-700"
                              : "text-slate-900"
                          }`}
                        >
                          {rec.record_type === "expense" ? "-" : "+"}
                          {formatCurrency(rec.amount)}
                        </span>

                        {confirmDeleteId === rec.id ? (
                          <div className="flex items-center gap-1 ml-1">
                            <Button
                              type="button"
                              variant="destructive"
                              size="sm"
                              className="h-7 px-2 text-xs"
                              disabled={deleteRecordMutation.isPending}
                              onClick={() =>
                                deleteRecordMutation.mutate(rec.id)
                              }
                            >
                              {deleteRecordMutation.isPending
                                ? "..."
                                : "Delete"}
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="h-7 px-1.5 text-xs"
                              onClick={() => setConfirmDeleteId(null)}
                            >
                              Cancel
                            </Button>
                          </div>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => openEditRecordModal(rec)}
                              className="text-slate-400 hover:text-slate-700 p-1 rounded"
                              title="Edit transaction"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(rec.id)}
                              className="text-slate-400 hover:text-red-600 p-1 rounded"
                              title="Delete transaction"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
