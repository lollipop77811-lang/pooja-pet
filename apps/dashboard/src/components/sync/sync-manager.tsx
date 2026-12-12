"use client";

import { useCallback, useState } from "react";
import { formatRupees } from "@restaurant-saas/pricing";
import { AlertTriangle, CheckCircle2, RefreshCw, ShieldAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import type { OutletSummary } from "@/lib/types";

export interface PosDeviceRow {
  id: string;
  outletId: string;
  name: string;
  deviceCode: string;
  invoiceSeries: string;
  lastSyncedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
  pendingCount?: number | null;
}

export interface SyncReviewRow {
  id: string;
  outletId: string;
  deviceId: string;
  orderId: string | null;
  invoiceId: string | null;
  clientId: string;
  reason: string;
  status: "PENDING" | "APPROVED" | "RESOLVED" | "DISMISSED";
  details: Record<string, unknown> | null;
  resolutionNote: string | null;
  resolvedAt: string | null;
  createdAt: string;
}

interface SyncManagerProps {
  outlets: OutletSummary[];
  initialOutletId: string;
  initialDevices: PosDeviceRow[];
  initialReviews: SyncReviewRow[];
  canManageDevices: boolean;
}

function formatIst(iso: string | null): string {
  if (!iso) return "Never";
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(iso));
}

export function SyncManager({
  outlets,
  initialOutletId,
  initialDevices,
  initialReviews,
  canManageDevices,
}: SyncManagerProps) {
  const [selectedOutletId, setSelectedOutletId] = useState(initialOutletId);
  const [devices, setDevices] = useState<PosDeviceRow[]>(initialDevices);
  const [reviews, setReviews] = useState<SyncReviewRow[]>(initialReviews);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notesByReviewId, setNotesByReviewId] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadOutletSync = useCallback(async (outletId: string) => {
    setLoading(true);
    setError(null);
    try {
      const [devRes, revRes] = await Promise.all([
        fetch(`/api/outlets/${outletId}/pos-devices`),
        fetch(`/api/sync/review?outletId=${outletId}`),
      ]);
      if (devRes.ok) {
        setDevices((await devRes.json()) as PosDeviceRow[]);
      }
      if (revRes.ok) {
        setReviews((await revRes.json()) as SyncReviewRow[]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load sync data");
    } finally {
      setLoading(false);
    }
  }, []);

  const handleOutletChange = (outletId: string) => {
    setSelectedOutletId(outletId);
    void loadOutletSync(outletId);
  };

  const handleRevoke = async (device: PosDeviceRow) => {
    setBusyId(device.id);
    setError(null);
    try {
      const res = await fetch(`/api/pos-devices/${device.id}/revoke`, {
        method: "POST",
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(body.message || "Failed to revoke device");
      }
      await loadOutletSync(selectedOutletId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Revoke failed");
    } finally {
      setBusyId(null);
    }
  };

  const handleResolve = async (
    reviewId: string,
    action: "APPROVE" | "RESOLVE" | "DISMISS",
  ) => {
    const note = (notesByReviewId[reviewId] ?? "").trim();
    if (!note) {
      setError("Please enter a resolution note before resolving a review item.");
      return;
    }
    setBusyId(reviewId);
    setError(null);
    try {
      const res = await fetch(`/api/sync/review/${reviewId}/resolve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, note }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(body.message || "Failed to resolve review item");
      }
      await loadOutletSync(selectedOutletId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Resolve failed");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Offline Sync &amp; POS Devices</h1>
          <p className="text-sm text-muted-foreground">
            Monitor registered POS terminals, last sync times, and review flagged offline bills.
          </p>
        </div>
        <div className="flex items-center gap-3">
          {outlets.length > 1 && (
            <select
              aria-label="Select outlet"
              value={selectedOutletId}
              onChange={(e) => handleOutletChange(e.target.value)}
              className="h-9 rounded-md border bg-background px-3 text-sm"
            >
              {outlets.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name} ({o.code})
                </option>
              ))}
            </select>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={loading}
            onClick={() => void loadOutletSync(selectedOutletId)}
          >
            <RefreshCw className={`mr-2 size-4 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          {error}
        </div>
      )}

      {/* Registered POS Devices */}
      <Card>
        <CardHeader>
          <CardTitle>POS Devices</CardTitle>
          <CardDescription>
            Each registered terminal has its own invoice series and sync timestamp.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {devices.length === 0 ? (
            <p className="text-sm text-muted-foreground">No POS devices registered for this outlet yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-xs text-muted-foreground">
                    <th className="py-2 pr-4 font-medium">Name</th>
                    <th className="py-2 pr-4 font-medium">Device Code</th>
                    <th className="py-2 pr-4 font-medium">Invoice Series</th>
                    <th className="py-2 pr-4 font-medium">Last Sync (IST)</th>
                    <th className="py-2 pr-4 font-medium">Pending Count</th>
                    <th className="py-2 pr-4 font-medium">Status</th>
                    {canManageDevices && <th className="py-2 text-right font-medium">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {devices.map((d) => {
                    const isRevoked = Boolean(d.revokedAt);
                    return (
                      <tr key={d.id}>
                        <td className="py-3 pr-4 font-medium">{d.name}</td>
                        <td className="py-3 pr-4 font-mono">{d.deviceCode}</td>
                        <td className="py-3 pr-4 font-mono">{d.invoiceSeries}</td>
                        <td className="py-3 pr-4">{formatIst(d.lastSyncedAt)}</td>
                        <td className="py-3 pr-4">
                          {typeof d.pendingCount === "number" ? d.pendingCount : "Unknown (offline)"}
                        </td>
                        <td className="py-3 pr-4">
                          {isRevoked ? (
                            <Badge variant="destructive">Revoked</Badge>
                          ) : (
                            <Badge variant="secondary">Active</Badge>
                          )}
                        </td>
                        {canManageDevices && (
                          <td className="py-3 text-right">
                            {!isRevoked && (
                              <Button
                                type="button"
                                variant="destructive"
                                size="sm"
                                disabled={busyId === d.id}
                                onClick={() => void handleRevoke(d)}
                              >
                                {busyId === d.id ? "Revoking..." : "Revoke"}
                              </Button>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Sync Review Queue */}
      <Card>
        <CardHeader>
          <CardTitle>Offline Sync Review Queue</CardTitle>
          <CardDescription>
            Flagged price differences, invoice sequence gaps, and possible duplicate tables.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {reviews.length === 0 ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <CheckCircle2 className="size-4 text-emerald-600" />
              No sync items to review.
            </div>
          ) : (
            reviews.map((rev) => {
              const isPending = rev.status === "PENDING";
              const details = rev.details ?? {};
              const deviceTotals = details.deviceTotals as { grandTotalPaise?: number } | undefined;
              const serverTotals = details.serverTotals as { grandTotalPaise?: number } | undefined;

              return (
                <div
                  key={rev.id}
                  className="rounded-lg border p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {isPending ? (
                        <AlertTriangle className="size-4 text-amber-600" />
                      ) : (
                        <ShieldAlert className="size-4 text-muted-foreground" />
                      )}
                      <span className="font-semibold">{rev.reason}</span>
                      <Badge variant={isPending ? "destructive" : "secondary"}>
                        {rev.status}
                      </Badge>
                    </div>
                    <span className="text-xs text-muted-foreground">
                      {formatIst(rev.createdAt)}
                    </span>
                  </div>

                  {deviceTotals && serverTotals && (
                    <p className="text-xs text-muted-foreground">
                      Device total:{" "}
                      <span className="font-mono font-semibold text-foreground">
                        {formatRupees(Number(deviceTotals.grandTotalPaise ?? 0))}
                      </span>{" "}
                      vs Server snapshot:{" "}
                      <span className="font-mono font-semibold text-foreground">
                        {formatRupees(Number(serverTotals.grandTotalPaise ?? 0))}
                      </span>
                    </p>
                  )}

                  {!deviceTotals && Object.keys(details).length > 0 && (
                    <pre className="rounded bg-muted p-2 text-xs overflow-x-auto">
                      {JSON.stringify(details, null, 2)}
                    </pre>
                  )}

                  {isPending ? (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <Input
                        placeholder="Resolution note (required)..."
                        value={notesByReviewId[rev.id] ?? ""}
                        onChange={(e) =>
                          setNotesByReviewId((prev) => ({
                            ...prev,
                            [rev.id]: e.target.value,
                          }))
                        }
                        className="max-w-sm"
                      />
                      <Button
                        type="button"
                        size="sm"
                        disabled={busyId === rev.id}
                        onClick={() => void handleResolve(rev.id, "APPROVE")}
                      >
                        Approve
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busyId === rev.id}
                        onClick={() => void handleResolve(rev.id, "RESOLVE")}
                      >
                        Resolve
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={busyId === rev.id}
                        onClick={() => void handleResolve(rev.id, "DISMISS")}
                      >
                        Dismiss
                      </Button>
                    </div>
                  ) : (
                    rev.resolutionNote && (
                      <p className="text-xs text-muted-foreground">
                        Note: {rev.resolutionNote} ({formatIst(rev.resolvedAt)})
                      </p>
                    )
                  )}
                </div>
              );
            })
          )}
        </CardContent>
      </Card>
    </div>
  );
}
