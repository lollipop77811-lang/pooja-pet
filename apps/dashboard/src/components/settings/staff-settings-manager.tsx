"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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

interface ShiftRow {
  id: string;
  name: string;
  startTime: string;
  endTime: string;
  breakMinutes: number;
  graceMinutes: number;
}

interface LeaveTypeRow {
  id: string;
  name: string;
  isPaid: boolean;
}

interface HolidayRow {
  id: string;
  outletId: string | null;
  date: string;
  name: string;
  isPaid: boolean;
}

export function StaffSettingsManager({ outlets }: { outlets: OutletSummary[] }) {
  const [outletId, setOutletId] = useState(outlets[0]?.id ?? "");
  const [shifts, setShifts] = useState<ShiftRow[]>([]);
  const [leaveTypes, setLeaveTypes] = useState<LeaveTypeRow[]>([]);
  const [holidays, setHolidays] = useState<HolidayRow[]>([]);
  const [presentPercent, setPresentPercent] = useState("75");
  const [halfDayPercent, setHalfDayPercent] = useState("40");

  // New shift form
  const [shiftName, setShiftName] = useState("");
  const [startTime, setStartTime] = useState("09:00");
  const [endTime, setEndTime] = useState("18:00");
  const [breakMinutes, setBreakMinutes] = useState("30");
  const [graceMinutes, setGraceMinutes] = useState("10");

  // New leave type
  const [ltName, setLtName] = useState("");
  const [ltPaid, setLtPaid] = useState(true);

  // New holiday
  const [holDate, setHolDate] = useState("");
  const [holName, setHolName] = useState("");
  const [holPaid, setHolPaid] = useState(true);

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const reloadAll = useCallback(async (targetOutletId: string) => {
    if (!targetOutletId) return;
    const [sRes, ltRes, hRes, setRes] = await Promise.all([
      fetch(`/api/attendance/shifts?outletId=${targetOutletId}`, { cache: "no-store" }),
      fetch("/api/attendance/leave-types", { cache: "no-store" }),
      fetch(`/api/attendance/holidays?outletId=${targetOutletId}`, { cache: "no-store" }),
      fetch("/api/attendance/settings", { cache: "no-store" }),
    ]);
    const [sData, ltData, hData, setData] = await Promise.all([
      sRes.json(),
      ltRes.json(),
      hRes.json(),
      setRes.json(),
    ]);
    if (Array.isArray(sData)) setShifts(sData);
    if (Array.isArray(ltData)) setLeaveTypes(ltData);
    if (Array.isArray(hData)) setHolidays(hData);
    if (typeof setData?.presentPercent === "number") {
      setPresentPercent(String(setData.presentPercent));
      setHalfDayPercent(String(setData.halfDayPercent));
    }
  }, []);

  useEffect(() => {
    if (!outletId) return;
    let active = true;
    Promise.all([
      fetch(`/api/attendance/shifts?outletId=${outletId}`, { cache: "no-store" }),
      fetch("/api/attendance/leave-types", { cache: "no-store" }),
      fetch(`/api/attendance/holidays?outletId=${outletId}`, { cache: "no-store" }),
      fetch("/api/attendance/settings", { cache: "no-store" }),
    ])
      .then(async ([sRes, ltRes, hRes, setRes]) => {
        const [sData, ltData, hData, setData] = await Promise.all([
          sRes.json(),
          ltRes.json(),
          hRes.json(),
          setRes.json(),
        ]);
        if (!active) return;
        if (Array.isArray(sData)) setShifts(sData);
        if (Array.isArray(ltData)) setLeaveTypes(ltData);
        if (Array.isArray(hData)) setHolidays(hData);
        if (typeof setData?.presentPercent === "number") {
          setPresentPercent(String(setData.presentPercent));
          setHalfDayPercent(String(setData.halfDayPercent));
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [outletId]);

  const createShift = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const res = await fetch("/api/attendance/shifts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        outletId,
        name: shiftName.trim(),
        startTime,
        endTime,
        breakMinutes: Number(breakMinutes) || 0,
        graceMinutes: Number(graceMinutes) || 10,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.message ?? "Could not create shift");
      return;
    }
    setShiftName("");
    setNotice("Shift created.");
    await reloadAll(outletId);
  };

  const createLeaveType = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const res = await fetch("/api/attendance/leave-types", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: ltName.trim(), isPaid: ltPaid }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.message ?? "Could not create leave type");
      return;
    }
    setLtName("");
    setNotice("Leave type created.");
    await reloadAll(outletId);
  };

  const createHoliday = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const res = await fetch("/api/attendance/holidays", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ outletId, date: holDate, name: holName.trim(), isPaid: holPaid }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.message ?? "Could not add holiday");
      return;
    }
    setHolDate("");
    setHolName("");
    setNotice("Holiday added.");
    await reloadAll(outletId);
  };

  const saveRules = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const res = await fetch("/api/attendance/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        presentPercent: Number(presentPercent),
        halfDayPercent: Number(halfDayPercent),
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.message ?? "Could not save rules");
      return;
    }
    setNotice("Attendance rules updated.");
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Staff &amp; Attendance Settings</h1>
          <p className="text-sm text-muted-foreground">
            Configure outlet shifts, leave types, holidays, and attendance status thresholds.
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

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Attendance Rules</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={saveRules} className="flex flex-wrap items-end gap-4">
            <div className="space-y-1">
              <Label htmlFor="rule-present">Present threshold (%)</Label>
              <Input
                id="rule-present"
                type="number"
                value={presentPercent}
                onChange={(e) => setPresentPercent(e.target.value)}
                className="w-36"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="rule-half">Half-day threshold (%)</Label>
              <Input
                id="rule-half"
                type="number"
                value={halfDayPercent}
                onChange={(e) => setHalfDayPercent(e.target.value)}
                className="w-36"
              />
            </div>
            <Button type="submit">Save rules</Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Shifts</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <form onSubmit={createShift} className="grid grid-cols-2 gap-2 sm:grid-cols-6">
            <Input
              placeholder="Shift name"
              value={shiftName}
              onChange={(e) => setShiftName(e.target.value)}
              required
            />
            <Input type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} required />
            <Input type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} required />
            <Input
              type="number"
              placeholder="Break min"
              value={breakMinutes}
              onChange={(e) => setBreakMinutes(e.target.value)}
            />
            <Input
              type="number"
              placeholder="Grace min"
              value={graceMinutes}
              onChange={(e) => setGraceMinutes(e.target.value)}
            />
            <Button type="submit">Add shift</Button>
          </form>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Hours</TableHead>
                <TableHead>Break</TableHead>
                <TableHead>Grace</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shifts.map((s) => (
                <TableRow key={s.id}>
                  <TableCell className="font-medium">{s.name}</TableCell>
                  <TableCell className="font-mono text-xs">
                    {s.startTime} – {s.endTime}
                  </TableCell>
                  <TableCell>{s.breakMinutes}m</TableCell>
                  <TableCell>{s.graceMinutes}m</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Leave Types</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <form onSubmit={createLeaveType} className="flex flex-wrap items-center gap-2">
              <Input
                placeholder="Leave type name"
                value={ltName}
                onChange={(e) => setLtName(e.target.value)}
                className="flex-1"
                required
              />
              <label className="flex items-center gap-1.5 text-sm">
                <input
                  type="checkbox"
                  checked={ltPaid}
                  onChange={(e) => setLtPaid(e.target.checked)}
                />
                Paid
              </label>
              <Button type="submit">Add</Button>
            </form>
            <div className="flex flex-wrap gap-2">
              {leaveTypes.map((lt) => (
                <Badge key={lt.id} variant={lt.isPaid ? "default" : "secondary"}>
                  {lt.name} ({lt.isPaid ? "Paid" : "Unpaid"})
                </Badge>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Holidays</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <form onSubmit={createHoliday} className="flex flex-wrap items-center gap-2">
              <Input
                type="date"
                value={holDate}
                onChange={(e) => setHolDate(e.target.value)}
                className="w-36"
                required
              />
              <Input
                placeholder="Holiday name"
                value={holName}
                onChange={(e) => setHolName(e.target.value)}
                className="flex-1"
                required
              />
              <label className="flex items-center gap-1.5 text-sm">
                <input
                  type="checkbox"
                  checked={holPaid}
                  onChange={(e) => setHolPaid(e.target.checked)}
                />
                Paid
              </label>
              <Button type="submit">Add</Button>
            </form>
            <div className="space-y-1 text-sm">
              {holidays.map((h) => (
                <div key={h.id} className="flex justify-between border-b py-1">
                  <span className="font-mono text-xs">{h.date}</span>
                  <span>{h.name}</span>
                  <Badge variant="outline">{h.isPaid ? "Paid" : "Unpaid"}</Badge>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
