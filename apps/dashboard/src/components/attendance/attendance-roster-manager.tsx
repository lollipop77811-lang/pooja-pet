"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { OutletSummary } from "@/lib/types";

interface ShiftOption {
  id: string;
  name: string;
  startTime: string;
  endTime: string;
}

interface RosterDay {
  date: string;
  weekday: number;
  isWeekOff: boolean;
  shift: ShiftOption | null;
}

interface RosterStaffRow {
  userId: string;
  name: string;
  role: string;
  days: RosterDay[];
}

interface RosterGridResponse {
  dates: string[];
  shifts: ShiftOption[];
  staff: RosterStaffRow[];
}

function getMondayIst(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const day = dt.getUTCDay();
  const diff = day === 0 ? -6 : 1 - day;
  dt.setUTCDate(dt.getUTCDate() + diff);
  return dt.toISOString().slice(0, 10);
}

function shiftDateYmd(ymd: string, deltaDays: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

export function AttendanceRosterManager({ outlets }: { outlets: OutletSummary[] }) {
  const [outletId, setOutletId] = useState(outlets[0]?.id ?? "");
  const [weekStart, setWeekStart] = useState(() =>
    getMondayIst(new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10)),
  );
  const [grid, setGrid] = useState<RosterGridResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const reload = useCallback(async (targetOutletId: string, targetWeek: string) => {
    if (!targetOutletId) return;
    const res = await fetch(
      `/api/attendance/roster?outletId=${targetOutletId}&week=${targetWeek}`,
      { cache: "no-store" },
    );
    const data = await res.json();
    if (res.ok) setGrid(data);
  }, []);

  useEffect(() => {
    if (!outletId) return;
    let active = true;
    fetch(`/api/attendance/roster?outletId=${outletId}&week=${weekStart}`, {
      cache: "no-store",
    })
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.message ?? "Failed to load roster");
        if (active) {
          setGrid(data);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "Failed to load roster");
      });
    return () => {
      active = false;
    };
  }, [outletId, weekStart]);

  const updateCell = async (userId: string, date: string, value: string) => {
    setError(null);
    setNotice(null);
    const payload =
      value === "WEEK_OFF"
        ? { outletId, userId, date, isWeekOff: true }
        : value === ""
          ? { outletId, userId, date, isWeekOff: false, shiftId: null }
          : { outletId, userId, date, isWeekOff: false, shiftId: value };

    const res = await fetch("/api/attendance/roster", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.message ?? "Could not update roster");
      return;
    }
    await reload(outletId, weekStart);
  };

  const copyLastWeek = async () => {
    setError(null);
    setNotice(null);
    const prevWeek = shiftDateYmd(weekStart, -7);
    const prevRes = await fetch(
      `/api/attendance/roster?outletId=${outletId}&week=${prevWeek}`,
      { cache: "no-store" },
    );
    const prevGrid = (await prevRes.json()) as RosterGridResponse;
    if (!prevRes.ok || !Array.isArray(prevGrid.staff)) {
      setError("Could not load last week's roster");
      return;
    }

    for (const member of prevGrid.staff) {
      for (let i = 0; i < member.days.length; i += 1) {
        const prevDay = member.days[i];
        const targetDate = shiftDateYmd(weekStart, i);
        if (!prevDay.isWeekOff && !prevDay.shift) continue;
        await fetch("/api/attendance/roster", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            outletId,
            userId: member.userId,
            date: targetDate,
            isWeekOff: prevDay.isWeekOff,
            shiftId: prevDay.isWeekOff ? null : prevDay.shift?.id ?? null,
          }),
        });
      }
    }
    setNotice("Copied last week's roster.");
    await reload(outletId, weekStart);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Weekly Shift Roster</h1>
          <p className="text-sm text-muted-foreground">
            Assign shifts or week-offs per staff member and day.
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
            aria-label="Week starting"
            type="date"
            value={weekStart}
            onChange={(e) => setWeekStart(e.target.value)}
            className="w-40"
          />
          <Button variant="outline" onClick={() => void copyLastWeek()}>
            Copy last week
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
                <TableHead>Staff</TableHead>
                {(grid?.dates ?? []).map((d) => (
                  <TableHead key={d} className="font-mono text-xs">
                    {d}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {(grid?.staff ?? []).map((member) => (
                <TableRow key={member.userId}>
                  <TableCell className="font-medium whitespace-nowrap">
                    {member.name}
                  </TableCell>
                  {member.days.map((day) => {
                    const val = day.isWeekOff ? "WEEK_OFF" : day.shift?.id ?? "";
                    return (
                      <TableCell key={day.date} className="p-1.5">
                        <select
                          aria-label={`${member.name} ${day.date}`}
                          value={val}
                          onChange={(e) => void updateCell(member.userId, day.date, e.target.value)}
                          className="h-8 w-full min-w-[110px] rounded border bg-background px-1.5 text-xs"
                        >
                          <option value="">— Unassigned —</option>
                          <option value="WEEK_OFF">Week Off</option>
                          {(grid?.shifts ?? []).map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name} ({s.startTime})
                            </option>
                          ))}
                        </select>
                      </TableCell>
                    );
                  })}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
