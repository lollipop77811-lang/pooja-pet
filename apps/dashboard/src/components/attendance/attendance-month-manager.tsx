"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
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
import type { OutletSummary } from "@/lib/types";

interface SummaryDay {
  date: string;
  status: string;
  halfDayUnits: number;
  workedMinutes: number;
  isLate: boolean;
}

interface SummaryStaff {
  userId: string;
  name: string;
  role: string;
  days: SummaryDay[];
  totals: {
    present: number;
    halfDays: number;
    paidLeave: number;
    unpaidLeave: number;
    weekOffs: number;
    holidays: number;
    absent: number;
    lateCount: number;
    workedHours: number;
    totalHalfDayUnits: number;
  };
}

interface DayAttendanceRecord {
  id: string;
  userId: string;
  businessDate: string;
  clockInAt: string;
  clockOutAt: string | null;
  source: string;
  isLate: boolean;
  correctionReason: string | null;
}

const STATUS_BADGE: Record<string, { short: string; cls: string }> = {
  PRESENT: { short: "P", cls: "bg-emerald-500/20 text-emerald-700" },
  HALF_DAY: { short: "HD", cls: "bg-amber-500/20 text-amber-700" },
  ABSENT: { short: "A", cls: "bg-rose-500/20 text-rose-700" },
  LEAVE_PAID: { short: "LP", cls: "bg-blue-500/20 text-blue-700" },
  LEAVE_UNPAID: { short: "LU", cls: "bg-slate-500/20 text-slate-700" },
  WEEK_OFF: { short: "WO", cls: "bg-muted text-muted-foreground" },
  HOLIDAY: { short: "H", cls: "bg-purple-500/20 text-purple-700" },
};

function isoToIstTimeInput(iso: string | null): string {
  if (!iso) return "";
  const ist = new Date(new Date(iso).getTime() + 330 * 60_000);
  return ist.toISOString().slice(11, 16);
}

export function AttendanceMonthManager({ outlets }: { outlets: OutletSummary[] }) {
  const [outletId, setOutletId] = useState(outlets[0]?.id ?? "");
  const [month, setMonth] = useState(() =>
    new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 7),
  );
  const [staff, setStaff] = useState<SummaryStaff[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Cell modal
  const [selectedCell, setSelectedCell] = useState<{
    userId: string;
    name: string;
    date: string;
    day: SummaryDay;
  } | null>(null);
  const [cellRecords, setCellRecords] = useState<DayAttendanceRecord[]>([]);
  const [editRecordId, setEditRecordId] = useState<string | null>(null);
  const [clockInTime, setClockInTime] = useState("09:00");
  const [clockOutTime, setClockOutTime] = useState("17:00");
  const [reason, setReason] = useState("");

  const reloadSummary = useCallback(async (targetOutletId: string, targetMonth: string) => {
    if (!targetOutletId) return;
    const res = await fetch(
      `/api/attendance/summary?outletId=${targetOutletId}&month=${targetMonth}`,
      { cache: "no-store" },
    );
    const data = await res.json();
    if (res.ok && Array.isArray(data.staff)) {
      setStaff(data.staff);
    }
  }, []);

  useEffect(() => {
    if (!outletId) return;
    let active = true;
    fetch(`/api/attendance/summary?outletId=${outletId}&month=${month}`, {
      cache: "no-store",
    })
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.message ?? "Failed to load monthly attendance");
        if (active) {
          setStaff(Array.isArray(data.staff) ? data.staff : []);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "Failed to load");
      });
    return () => {
      active = false;
    };
  }, [outletId, month]);

  const openCell = async (member: SummaryStaff, day: SummaryDay) => {
    setSelectedCell({ userId: member.userId, name: member.name, date: day.date, day });
    setReason("");
    setError(null);
    const res = await fetch(
      `/api/attendance/attendance?outletId=${outletId}&date=${day.date}`,
      { cache: "no-store" },
    );
    const list = (await res.json()) as DayAttendanceRecord[];
    const userRows = Array.isArray(list)
      ? list.filter((r) => r.userId === member.userId)
      : [];
    setCellRecords(userRows);
    if (userRows.length > 0) {
      setEditRecordId(userRows[0].id);
      setClockInTime(isoToIstTimeInput(userRows[0].clockInAt) || "09:00");
      setClockOutTime(isoToIstTimeInput(userRows[0].clockOutAt) || "17:00");
    } else {
      setEditRecordId(null);
      setClockInTime("09:00");
      setClockOutTime("17:00");
    }
  };

  const submitCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCell) return;
    setError(null);
    const clockInIso = `${selectedCell.date}T${clockInTime}:00+05:30`;
    const outDate =
      clockOutTime <= clockInTime
        ? new Date(new Date(`${selectedCell.date}T00:00:00Z`).getTime() + 86_400_000)
            .toISOString()
            .slice(0, 10)
        : selectedCell.date;
    const clockOutIso = clockOutTime ? `${outDate}T${clockOutTime}:00+05:30` : null;

    const url = editRecordId
      ? `/api/attendance/${editRecordId}`
      : "/api/attendance/attendance";
    const method = editRecordId ? "PATCH" : "POST";
    const body = editRecordId
      ? { clockInAt: clockInIso, clockOutAt: clockOutIso, reason: reason.trim() }
      : {
          outletId,
          userId: selectedCell.userId,
          businessDate: selectedCell.date,
          clockInAt: clockInIso,
          clockOutAt: clockOutIso,
          reason: reason.trim(),
        };

    const res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.message ?? "Could not save attendance correction");
      return;
    }
    setSelectedCell(null);
    setNotice("Attendance updated and audit-logged.");
    await reloadSummary(outletId, month);
  };

  const days = staff[0]?.days ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Monthly Attendance</h1>
          <p className="text-sm text-muted-foreground">
            Click any day cell to view or correct clock-in/out times (reason required).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Outlet"
            value={outletId}
            onChange={(e) => setOutletId(e.target.value)}
            className="h-9 rounded-md border bg-background px-3 text-sm"
          >
            {outlets.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
          <Input
            aria-label="Month"
            type="month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            className="w-40"
          />
          <Button
            variant="outline"
            type="button"
            onClick={() => {
              window.location.href = `/api/attendance/summary/export?outletId=${outletId}&month=${month}`;
            }}
          >
            Export Excel
          </Button>
        </div>
      </div>

      {error && (
        <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>
      )}
      {notice && (
        <p className="rounded-md bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700">{notice}</p>
      )}

      <Card>
        <CardContent className="overflow-x-auto p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="sticky left-0 bg-background">Staff</TableHead>
                {days.map((d) => (
                  <TableHead key={d.date} className="px-1.5 text-center font-mono text-xs">
                    {d.date.slice(8, 10)}
                  </TableHead>
                ))}
                <TableHead className="text-right">P</TableHead>
                <TableHead className="text-right">HD</TableHead>
                <TableHead className="text-right">A</TableHead>
                <TableHead className="text-right">Late</TableHead>
                <TableHead className="text-right">Hrs</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {staff.map((m) => (
                <TableRow key={m.userId}>
                  <TableCell className="sticky left-0 bg-background font-medium whitespace-nowrap">
                    {m.name}
                  </TableCell>
                  {m.days.map((d) => {
                    const badge = STATUS_BADGE[d.status] ?? {
                      short: "?",
                      cls: "bg-muted",
                    };
                    return (
                      <TableCell key={d.date} className="p-1 text-center">
                        <button
                          type="button"
                          data-testid={`att-cell-${m.userId}-${d.date}`}
                          onClick={() => void openCell(m, d)}
                          className={`inline-flex h-7 w-7 items-center justify-center rounded text-[11px] font-semibold cursor-pointer ${badge.cls}`}
                          title={`${d.date}: ${d.status}`}
                        >
                          {badge.short}
                        </button>
                      </TableCell>
                    );
                  })}
                  <TableCell className="text-right font-mono text-xs">{m.totals.present}</TableCell>
                  <TableCell className="text-right font-mono text-xs">{m.totals.halfDays}</TableCell>
                  <TableCell className="text-right font-mono text-xs">{m.totals.absent}</TableCell>
                  <TableCell className="text-right font-mono text-xs">{m.totals.lateCount}</TableCell>
                  <TableCell className="text-right font-mono text-xs">{m.totals.workedHours}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog open={Boolean(selectedCell)} onOpenChange={(o) => !o && setSelectedCell(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {selectedCell?.name} — {selectedCell?.date}
            </DialogTitle>
          </DialogHeader>
          <form onSubmit={submitCorrection} className="space-y-4">
            <div className="text-xs text-muted-foreground">
              {cellRecords.length > 0
                ? `Editing existing record (${cellRecords[0].source})`
                : "No clock-in recorded — adding manual attendance entry."}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="corr-in">Clock In (IST)</Label>
                <Input
                  id="corr-in"
                  type="time"
                  value={clockInTime}
                  onChange={(e) => setClockInTime(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="corr-out">Clock Out (IST)</Label>
                <Input
                  id="corr-out"
                  type="time"
                  value={clockOutTime}
                  onChange={(e) => setClockOutTime(e.target.value)}
                  required
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="corr-reason">Correction reason</Label>
              <Input
                id="corr-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. Forgot to clock out"
                required
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setSelectedCell(null)}>
                Cancel
              </Button>
              <Button type="submit">Save correction</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
