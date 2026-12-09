"use client";

import { useCallback, useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

interface StaffOption {
  id: string;
  name: string;
  username: string;
}

interface SalaryStructureRow {
  id: string;
  userId: string;
  effectiveFrom: string;
  payType: "MONTHLY" | "DAILY";
  amountPaise: number;
  overtimeRatePaisePerHour: number | null;
  dayDivisor: "CALENDAR_DAYS" | "FIXED_30" | "FIXED_26";
  notes: string | null;
  user: { id: string; name: string; username: string };
}

function formatRupees(paise: number): string {
  return `₹${(paise / 100).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function rupeesToPaise(input: string): number {
  const cleaned = input.trim();
  if (!cleaned) return 0;
  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return Math.round(parsed * 100);
}

function todayIstYmd(): string {
  return new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
}

const SELECT_CLS =
  "flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";

export function PayrollStructuresManager() {
  const [structures, setStructures] = useState<SalaryStructureRow[]>([]);
  const [staff, setStaff] = useState<StaffOption[]>([]);
  const [filterUserId, setFilterUserId] = useState<string>("ALL");
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [userId, setUserId] = useState("");
  const [effectiveFrom, setEffectiveFrom] = useState(todayIstYmd);
  const [payType, setPayType] = useState<"MONTHLY" | "DAILY">("MONTHLY");
  const [amountRupees, setAmountRupees] = useState("");
  const [overtimeRupees, setOvertimeRupees] = useState("");
  const [dayDivisor, setDayDivisor] = useState<"CALENDAR_DAYS" | "FIXED_30" | "FIXED_26">(
    "CALENDAR_DAYS",
  );
  const [notes, setNotes] = useState("");

  const loadData = useCallback(
    async (showSpinner = true) => {
      if (showSpinner) setLoading(true);
      setError(null);
      try {
        const qs = filterUserId !== "ALL" ? `?userId=${encodeURIComponent(filterUserId)}` : "";
        const [structRes, staffRes] = await Promise.all([
          fetch(`/api/payroll/structures${qs}`, { cache: "no-store" }),
          fetch("/api/staff", { cache: "no-store" }),
        ]);
        if (structRes.ok) {
          const data = (await structRes.json()) as SalaryStructureRow[];
          setStructures(Array.isArray(data) ? data : []);
        } else {
          const err = (await structRes.json().catch(() => ({}))) as { message?: string };
          setError(err.message ?? "Failed to load salary structures");
        }
        if (staffRes.ok) {
          const sData = (await staffRes.json()) as { items?: StaffOption[] } | StaffOption[];
          const list = Array.isArray(sData) ? sData : sData.items ?? [];
          setStaff(list);
          if (!userId && list.length > 0) {
            setUserId(list[0].id);
          }
        }
      } finally {
        setLoading(false);
      }
    },
    [filterUserId, userId],
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadData(false);
    }, 0);
    return () => clearTimeout(timer);
  }, [loadData]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (!userId || !effectiveFrom || !amountRupees) {
      setError("Please fill staff, effective date, and amount.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch("/api/payroll/structures", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId,
          effectiveFrom,
          payType,
          amountPaise: rupeesToPaise(amountRupees),
          overtimeRatePaisePerHour: overtimeRupees.trim()
            ? rupeesToPaise(overtimeRupees)
            : null,
          dayDivisor,
          notes: notes.trim() || undefined,
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { message?: string };
        setError(err.message ?? "Failed to save salary structure");
        return;
      }
      setNotice("Salary structure saved.");
      setDialogOpen(false);
      setAmountRupees("");
      setOvertimeRupees("");
      setNotes("");
      await loadData();
    } finally {
      setSubmitting(false);
    }
  };

  const handleArchive = async (id: string) => {
    setError(null);
    setNotice(null);
    const res = await fetch(`/api/payroll/structures/${id}`, {
      method: "DELETE",
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { message?: string };
      setError(err.message ?? "Failed to archive salary structure");
      return;
    }
    setNotice("Salary structure archived.");
    await loadData();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Salary Structures</h1>
          <p className="text-sm text-muted-foreground">
            Salary history per staff member with effective dates and day divisors.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <select
            aria-label="Filter by staff"
            className="h-9 w-48 rounded-md border border-input bg-background px-3 text-sm"
            value={filterUserId}
            onChange={(e) => setFilterUserId(e.target.value)}
          >
            <option value="ALL">All staff</option>
            {staff.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <Button onClick={() => setDialogOpen(true)}>
            <Plus className="mr-1.5 size-4" />
            Add Structure
          </Button>
        </div>
      </div>

      {error && (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 px-4 py-2.5 text-sm text-destructive">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-4 py-2.5 text-sm text-emerald-700">
          {notice}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Structure History</CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <p className="py-6 text-center text-sm text-muted-foreground">Loading...</p>
          ) : structures.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              No salary structures configured yet.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Staff</TableHead>
                  <TableHead>Effective From</TableHead>
                  <TableHead>Pay Type</TableHead>
                  <TableHead>Amount</TableHead>
                  <TableHead>Overtime / Hr</TableHead>
                  <TableHead>Day Divisor</TableHead>
                  <TableHead>Notes</TableHead>
                  <TableHead className="w-20 text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {structures.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="font-medium">{row.user.name}</TableCell>
                    <TableCell>{row.effectiveFrom}</TableCell>
                    <TableCell>
                      <Badge variant="secondary">{row.payType}</Badge>
                    </TableCell>
                    <TableCell>{formatRupees(row.amountPaise)}</TableCell>
                    <TableCell>
                      {row.overtimeRatePaisePerHour !== null
                        ? formatRupees(row.overtimeRatePaisePerHour)
                        : "—"}
                    </TableCell>
                    <TableCell>{row.dayDivisor}</TableCell>
                    <TableCell className="text-muted-foreground">
                      {row.notes ?? "—"}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label="Archive structure"
                        onClick={() => void handleArchive(row.id)}
                      >
                        <Trash2 className="size-4 text-destructive" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add Salary Structure</DialogTitle>
          </DialogHeader>
          <form onSubmit={(e) => void handleCreate(e)} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="struct-staff">Staff Member</Label>
              <select
                id="struct-staff"
                className={SELECT_CLS}
                value={userId}
                onChange={(e) => setUserId(e.target.value)}
              >
                {staff.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.username})
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="struct-effective">Effective From</Label>
                <Input
                  id="struct-effective"
                  type="date"
                  value={effectiveFrom}
                  onChange={(e) => setEffectiveFrom(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="struct-paytype">Pay Type</Label>
                <select
                  id="struct-paytype"
                  className={SELECT_CLS}
                  value={payType}
                  onChange={(e) => setPayType(e.target.value as "MONTHLY" | "DAILY")}
                >
                  <option value="MONTHLY">MONTHLY</option>
                  <option value="DAILY">DAILY</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="struct-amount">
                  {payType === "MONTHLY" ? "Monthly Salary (₹)" : "Daily Wage (₹)"}
                </Label>
                <Input
                  id="struct-amount"
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder="25000"
                  value={amountRupees}
                  onChange={(e) => setAmountRupees(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="struct-ot">Overtime Rate / Hr (₹, optional)</Label>
                <Input
                  id="struct-ot"
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder="200"
                  value={overtimeRupees}
                  onChange={(e) => setOvertimeRupees(e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="struct-divisor">Day Divisor</Label>
              <select
                id="struct-divisor"
                className={SELECT_CLS}
                value={dayDivisor}
                onChange={(e) =>
                  setDayDivisor(e.target.value as "CALENDAR_DAYS" | "FIXED_30" | "FIXED_26")
                }
              >
                <option value="CALENDAR_DAYS">Calendar Days</option>
                <option value="FIXED_30">Fixed 30 Days</option>
                <option value="FIXED_26">Fixed 26 Days</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="struct-notes">Notes (optional)</Label>
              <Input
                id="struct-notes"
                placeholder="Annual increment / joining salary"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={submitting}>
                {submitting ? "Saving..." : "Save Structure"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
