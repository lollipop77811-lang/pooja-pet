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

interface SalaryAdvanceRow {
  id: string;
  userId: string;
  date: string;
  amountPaise: number;
  recoverPerMonthPaise: number;
  recoveredPaise: number;
  remainingPaise: number;
  note: string | null;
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

export function PayrollAdvancesManager() {
  const [advances, setAdvances] = useState<SalaryAdvanceRow[]>([]);
  const [staff, setStaff] = useState<StaffOption[]>([]);
  const [filterUserId, setFilterUserId] = useState<string>("ALL");
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [userId, setUserId] = useState("");
  const [date, setDate] = useState(todayIstYmd);
  const [amountRupees, setAmountRupees] = useState("");
  const [recoverRupees, setRecoverRupees] = useState("");
  const [note, setNote] = useState("");

  const loadData = useCallback(
    async (showSpinner = true) => {
      if (showSpinner) setLoading(true);
      setError(null);
      try {
        const qs = filterUserId !== "ALL" ? `?userId=${encodeURIComponent(filterUserId)}` : "";
        const [advRes, staffRes] = await Promise.all([
          fetch(`/api/payroll/advances${qs}`, { cache: "no-store" }),
          fetch("/api/staff", { cache: "no-store" }),
        ]);
        if (advRes.ok) {
          const data = (await advRes.json()) as SalaryAdvanceRow[];
          setAdvances(Array.isArray(data) ? data : []);
        } else {
          const err = (await advRes.json().catch(() => ({}))) as { message?: string };
          setError(err.message ?? "Failed to load salary advances");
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
    const amountPaise = rupeesToPaise(amountRupees);
    const recoverPerMonthPaise = rupeesToPaise(recoverRupees);
    if (!userId || !date || amountPaise <= 0 || recoverPerMonthPaise <= 0) {
      setError("Please fill staff, date, amount, and monthly recovery.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch("/api/payroll/advances", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId,
          date,
          amountPaise,
          recoverPerMonthPaise,
          note: note.trim() || undefined,
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { message?: string };
        setError(err.message ?? "Failed to create advance");
        return;
      }
      setNotice("Salary advance recorded.");
      setDialogOpen(false);
      setAmountRupees("");
      setRecoverRupees("");
      setNote("");
      await loadData();
    } finally {
      setSubmitting(false);
    }
  };

  const handleArchive = async (id: string) => {
    setError(null);
    setNotice(null);
    const res = await fetch(`/api/payroll/advances/${id}`, {
      method: "DELETE",
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { message?: string };
      setError(err.message ?? "Failed to archive advance");
      return;
    }
    setNotice("Advance archived.");
    await loadData();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Salary Advances</h1>
          <p className="text-sm text-muted-foreground">
            Track staff advances, monthly recovery plans, and remaining balances.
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
            Add Advance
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
          <CardTitle className="text-base">Advances &amp; Recovery Plan</CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <p className="py-6 text-center text-sm text-muted-foreground">Loading...</p>
          ) : advances.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              No salary advances recorded.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Staff</TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead>Advance</TableHead>
                  <TableHead>Recover / Month</TableHead>
                  <TableHead>Recovered</TableHead>
                  <TableHead>Remaining</TableHead>
                  <TableHead>Note</TableHead>
                  <TableHead className="w-20 text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {advances.map((adv) => (
                  <TableRow key={adv.id}>
                    <TableCell className="font-medium">{adv.user.name}</TableCell>
                    <TableCell>{adv.date}</TableCell>
                    <TableCell>{formatRupees(adv.amountPaise)}</TableCell>
                    <TableCell>{formatRupees(adv.recoverPerMonthPaise)}</TableCell>
                    <TableCell>{formatRupees(adv.recoveredPaise)}</TableCell>
                    <TableCell>
                      <Badge
                        variant={adv.remainingPaise === 0 ? "secondary" : "default"}
                      >
                        {formatRupees(adv.remainingPaise)}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {adv.note ?? "—"}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        disabled={adv.recoveredPaise > 0}
                        aria-label="Archive advance"
                        onClick={() => void handleArchive(adv.id)}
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
            <DialogTitle>Add Salary Advance</DialogTitle>
          </DialogHeader>
          <form onSubmit={(e) => void handleCreate(e)} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="adv-staff">Staff Member</Label>
              <select
                id="adv-staff"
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

            <div className="space-y-1.5">
              <Label htmlFor="adv-date">Date</Label>
              <Input
                id="adv-date"
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                required
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="adv-amount">Advance Amount (₹)</Label>
                <Input
                  id="adv-amount"
                  type="number"
                  step="0.01"
                  min="1"
                  placeholder="3000"
                  value={amountRupees}
                  onChange={(e) => setAmountRupees(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="adv-recover">Recover / Month (₹)</Label>
                <Input
                  id="adv-recover"
                  type="number"
                  step="0.01"
                  min="1"
                  placeholder="1000"
                  value={recoverRupees}
                  onChange={(e) => setRecoverRupees(e.target.value)}
                  required
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="adv-note">Note (optional)</Label>
              <Input
                id="adv-note"
                placeholder="Medical / personal advance"
                value={note}
                onChange={(e) => setNote(e.target.value)}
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
                {submitting ? "Saving..." : "Save Advance"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
