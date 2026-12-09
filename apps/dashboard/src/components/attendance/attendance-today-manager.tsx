"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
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
import type { OutletSummary } from "@/lib/types";

interface AttendanceRecordRow {
  id: string;
  userId: string;
  businessDate: string;
  clockInAt: string;
  clockOutAt: string | null;
  source: string;
  isLate: boolean;
  workedMinutes: number | null;
  user: { id: string; name: string };
}

interface LeaveTypeRow {
  id: string;
  name: string;
  isPaid: boolean;
}

interface SummaryStaffRow {
  userId: string;
  name: string;
  role: string;
  days: Array<{ date: string; status: string }>;
}

function formatIstTime(iso: string | null): string {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(iso));
}

export function AttendanceTodayManager({ outlets }: { outlets: OutletSummary[] }) {
  const [outletId, setOutletId] = useState(outlets[0]?.id ?? "");
  const [todayDate] = useState(() =>
    new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10),
  );
  const [records, setRecords] = useState<AttendanceRecordRow[]>([]);
  const [staffSummary, setStaffSummary] = useState<SummaryStaffRow[]>([]);
  const [leaveTypes, setLeaveTypes] = useState<LeaveTypeRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Mark leave modal
  const [leaveTarget, setLeaveTarget] = useState<{ userId: string; name: string } | null>(null);
  const [leaveTypeId, setLeaveTypeId] = useState("");
  const [halfDay, setHalfDay] = useState(false);
  const [note, setNote] = useState("");

  const loadData = useCallback(async (targetOutletId: string) => {
    if (!targetOutletId) return;
    const month = todayDate.slice(0, 7);
    const [attRes, sumRes, ltRes] = await Promise.all([
      fetch(`/api/attendance/attendance?outletId=${targetOutletId}&date=${todayDate}`, {
        cache: "no-store",
      }),
      fetch(`/api/attendance/summary?outletId=${targetOutletId}&month=${month}`, {
        cache: "no-store",
      }),
      fetch("/api/attendance/leave-types", { cache: "no-store" }),
    ]);
    const [attData, sumData, ltData] = await Promise.all([
      attRes.json(),
      sumRes.json(),
      ltRes.json(),
    ]);
    if (Array.isArray(attData)) setRecords(attData);
    if (Array.isArray(sumData?.staff)) setStaffSummary(sumData.staff);
    if (Array.isArray(ltData)) {
      setLeaveTypes(ltData);
      if (ltData.length > 0 && !leaveTypeId) setLeaveTypeId(ltData[0].id);
    }
  }, [todayDate, leaveTypeId]);

  useEffect(() => {
    if (!outletId) return;
    let active = true;
    const month = todayDate.slice(0, 7);
    Promise.all([
      fetch(`/api/attendance/attendance?outletId=${outletId}&date=${todayDate}`, {
        cache: "no-store",
      }),
      fetch(`/api/attendance/summary?outletId=${outletId}&month=${month}`, {
        cache: "no-store",
      }),
      fetch("/api/attendance/leave-types", { cache: "no-store" }),
    ])
      .then(async ([attRes, sumRes, ltRes]) => {
        const [attData, sumData, ltData] = await Promise.all([
          attRes.json(),
          sumRes.json(),
          ltRes.json(),
        ]);
        if (!active) return;
        if (Array.isArray(attData)) setRecords(attData);
        if (Array.isArray(sumData?.staff)) setStaffSummary(sumData.staff);
        if (Array.isArray(ltData)) {
          setLeaveTypes(ltData);
          if (ltData.length > 0) setLeaveTypeId((prev) => prev || ltData[0].id);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [outletId, todayDate]);

  const openClockIns = useMemo(
    () => records.filter((r) => r.clockOutAt === null),
    [records],
  );
  const lateRecords = useMemo(() => records.filter((r) => r.isLate), [records]);
  const presentUserIds = useMemo(() => new Set(records.map((r) => r.userId)), [records]);
  const notComeStaff = useMemo(
    () =>
      staffSummary.filter((s) => {
        if (presentUserIds.has(s.userId)) return false;
        const todayEntry = s.days.find((d) => d.date === todayDate);
        return todayEntry?.status === "ABSENT";
      }),
    [staffSummary, presentUserIds, todayDate],
  );

  const submitLeave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!leaveTarget || !leaveTypeId) return;
    setError(null);
    const res = await fetch("/api/attendance/leaves", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        outletId,
        userId: leaveTarget.userId,
        date: todayDate,
        leaveTypeId,
        halfDay,
        note: note.trim() || undefined,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.message ?? "Could not mark leave");
      return;
    }
    setLeaveTarget(null);
    setNote("");
    setHalfDay(false);
    setNotice(`Marked leave for ${leaveTarget.name}.`);
    await loadData(outletId);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Attendance Today</h1>
          <p className="text-sm text-muted-foreground">
            Live attendance status for <span className="font-mono">{todayDate}</span> (IST).
          </p>
        </div>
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
      </div>

      {error && (
        <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>
      )}
      {notice && (
        <p className="rounded-md bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700">{notice}</p>
      )}

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground">Who is In (Open)</CardTitle>
          </CardHeader>
          <CardContent className="text-2xl font-semibold text-emerald-600">
            {openClockIns.length}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground">Total Clocked Today</CardTitle>
          </CardHeader>
          <CardContent className="text-2xl font-semibold">{records.length}</CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground">Late Arrivals</CardTitle>
          </CardHeader>
          <CardContent className="text-2xl font-semibold text-amber-600">
            {lateRecords.length}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground">Not Come Yet</CardTitle>
          </CardHeader>
          <CardContent className="text-2xl font-semibold text-rose-600">
            {notComeStaff.length}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Clock-ins Today (IST)</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Staff</TableHead>
                <TableHead>Clock In</TableHead>
                <TableHead>Clock Out</TableHead>
                <TableHead>Source</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {records.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="py-6 text-center text-muted-foreground">
                    No clock-ins recorded today.
                  </TableCell>
                </TableRow>
              ) : (
                records.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="font-medium">{r.user.name}</TableCell>
                    <TableCell className="font-mono text-xs">{formatIstTime(r.clockInAt)}</TableCell>
                    <TableCell className="font-mono text-xs">
                      {r.clockOutAt ? formatIstTime(r.clockOutAt) : "Open"}
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline">{r.source}</Badge>
                    </TableCell>
                    <TableCell className="space-x-1">
                      {!r.clockOutAt && <Badge className="bg-emerald-500/20 text-emerald-700">IN</Badge>}
                      {r.isLate && <Badge className="bg-amber-500/20 text-amber-700">LATE</Badge>}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Not Come Yet</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Staff</TableHead>
                <TableHead>Role</TableHead>
                <TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {notComeStaff.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={3} className="py-6 text-center text-muted-foreground">
                    All expected staff are accounted for.
                  </TableCell>
                </TableRow>
              ) : (
                notComeStaff.map((s) => (
                  <TableRow key={s.userId}>
                    <TableCell className="font-medium">{s.name}</TableCell>
                    <TableCell>{s.role}</TableCell>
                    <TableCell className="text-right">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setLeaveTarget({ userId: s.userId, name: s.name })}
                      >
                        Mark leave
                      </Button>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog open={Boolean(leaveTarget)} onOpenChange={(o) => !o && setLeaveTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Mark leave — {leaveTarget?.name}</DialogTitle>
          </DialogHeader>
          <form onSubmit={submitLeave} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="leave-type">Leave type</Label>
              <select
                id="leave-type"
                value={leaveTypeId}
                onChange={(e) => setLeaveTypeId(e.target.value)}
                className="h-9 w-full rounded-md border bg-background px-3 text-sm"
              >
                {leaveTypes.map((lt) => (
                  <option key={lt.id} value={lt.id}>
                    {lt.name} ({lt.isPaid ? "Paid" : "Unpaid"})
                  </option>
                ))}
              </select>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={halfDay}
                onChange={(e) => setHalfDay(e.target.checked)}
              />
              Half-day leave
            </label>
            <div className="space-y-1.5">
              <Label htmlFor="leave-note">Note (optional)</Label>
              <Input id="leave-note" value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setLeaveTarget(null)}>
                Cancel
              </Button>
              <Button type="submit">Save leave</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
