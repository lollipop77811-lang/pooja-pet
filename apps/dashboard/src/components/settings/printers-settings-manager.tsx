"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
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
import { Label } from "@/components/ui/label";
import { readApiClientError } from "@/lib/client-error";
import type { OutletRecord } from "@/lib/types";

interface PrinterRecord {
  id: string;
  outletId: string;
  name: string;
  role: "RECEIPT" | "KOT";
  connection: "LAN" | "AGENT_USB" | "BROWSER";
  host: string | null;
  port: number;
  paperWidth: number;
  isDefault: boolean;
}

interface PrintDeviceRecord {
  id: string;
  outletId: string;
  name: string;
  lastSeenAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export function PrintersSettingsManager({
  initialOutlets,
}: {
  initialOutlets: OutletRecord[];
}) {
  const activeOutlets = useMemo(
    () => initialOutlets.filter((o) => !o.archivedAt),
    [initialOutlets]
  );

  const [outletId, setOutletId] = useState<string>(activeOutlets[0]?.id ?? "");
  const [printers, setPrinters] = useState<PrinterRecord[]>([]);
  const [devices, setDevices] = useState<PrintDeviceRecord[]>([]);
  const [pairCode, setPairCode] = useState<{ code: string; expiresInSeconds: number } | null>(
    null
  );

  const [name, setName] = useState("");
  const [role, setRole] = useState<"RECEIPT" | "KOT">("RECEIPT");
  const [connection, setConnection] = useState<"LAN" | "AGENT_USB" | "BROWSER">("LAN");
  const [host, setHost] = useState("");
  const [port, setPort] = useState("9100");
  const [paperWidth, setPaperWidth] = useState<"58" | "80">("80");
  const [isDefault, setIsDefault] = useState(true);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!outletId) return;
    setError(null);
    try {
      const [printersRes, devicesRes] = await Promise.all([
        fetch(`/api/outlets/${outletId}/printers`),
        fetch(`/api/outlets/${outletId}/print-devices`),
      ]);
      if (!printersRes.ok) {
        setError(await readApiClientError(printersRes, "Failed to load printers."));
        return;
      }
      if (!devicesRes.ok) {
        setError(await readApiClientError(devicesRes, "Failed to load print devices."));
        return;
      }
      const pJson: unknown = await printersRes.json();
      const dJson: unknown = await devicesRes.json();
      setPrinters(pJson as PrinterRecord[]);
      setDevices(dJson as PrintDeviceRecord[]);
    } catch {
      setError("Network error while loading printer settings.");
    }
  }, [outletId]);

  useEffect(() => {
    if (!outletId) return;
    let cancelled = false;
    void (async () => {
      try {
        const [printersRes, devicesRes] = await Promise.all([
          fetch(`/api/outlets/${outletId}/printers`),
          fetch(`/api/outlets/${outletId}/print-devices`),
        ]);
        if (!printersRes.ok) {
          setError(await readApiClientError(printersRes, "Failed to load printers."));
          return;
        }
        if (!devicesRes.ok) {
          setError(await readApiClientError(devicesRes, "Failed to load print devices."));
          return;
        }
        const pJson: unknown = await printersRes.json();
        const dJson: unknown = await devicesRes.json();
        setError(null);
        setPrinters(pJson as PrinterRecord[]);
        setDevices(dJson as PrintDeviceRecord[]);
      } catch {
        if (!cancelled) {
          setError("Network error while loading printer settings.");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [outletId]);

  if (activeOutlets.length === 0) {
    return (
      <Card className="mx-auto max-w-3xl">
        <CardHeader>
          <CardTitle>Printers & Print Agents</CardTitle>
          <CardDescription>
            No active outlets found. Create an outlet before adding printers.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const handleAddPrinter = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    if (!name.trim()) {
      setError("Printer name is required.");
      return;
    }
    if (connection === "LAN" && !host.trim()) {
      setError("LAN printers require an IP address or hostname.");
      return;
    }
    const parsedPort = Number(port);
    if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
      setError("Port must be between 1 and 65535.");
      return;
    }

    setBusy(true);
    try {
      const res = await fetch(`/api/outlets/${outletId}/printers`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          role,
          connection,
          ...(connection === "LAN" ? { host: host.trim(), port: parsedPort } : {}),
          paperWidth: Number(paperWidth),
          isDefault,
        }),
      });
      if (!res.ok) {
        setError(await readApiClientError(res, "Could not add printer."));
        return;
      }
      setName("");
      setHost("");
      setNotice("Printer added.");
      await loadData();
    } finally {
      setBusy(false);
    }
  };

  const handleSetDefault = async (printerId: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/outlets/${outletId}/printers/${printerId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isDefault: true }),
      });
      if (!res.ok) {
        setError(await readApiClientError(res, "Could not set default printer."));
        return;
      }
      setNotice("Default printer updated.");
      await loadData();
    } finally {
      setBusy(false);
    }
  };

  const handleTestPrint = async (printerId: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/printers/${printerId}/test`, { method: "POST" });
      if (!res.ok) {
        setError(await readApiClientError(res, "Could not queue test page."));
        return;
      }
      setNotice("Test page queued for printing.");
    } finally {
      setBusy(false);
    }
  };

  const handleArchivePrinter = async (printerId: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(
        `/api/outlets/${outletId}/printers/${printerId}/archive`,
        { method: "POST" }
      );
      if (!res.ok) {
        setError(await readApiClientError(res, "Could not archive printer."));
        return;
      }
      await loadData();
    } finally {
      setBusy(false);
    }
  };

  const handleGeneratePairCode = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/print-devices/pair-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ outletId }),
      });
      if (!res.ok) {
        setError(await readApiClientError(res, "Could not generate pairing code."));
        return;
      }
      const json: unknown = await res.json();
      setPairCode(json as { code: string; expiresInSeconds: number });
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeDevice = async (deviceId: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/print-devices/${deviceId}/revoke`, {
        method: "POST",
      });
      if (!res.ok) {
        setError(await readApiClientError(res, "Could not revoke device."));
        return;
      }
      setNotice("Print agent device revoked.");
      await loadData();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Printers & Print Agents</h1>
          <p className="text-sm text-muted-foreground">
            Configure receipt/KOT printers and pair local print agents for LAN/USB printing.
          </p>
        </div>

        <select
          aria-label="Select Outlet"
          value={outletId}
          onChange={(e) => {
            setOutletId(e.target.value);
            setPairCode(null);
          }}
          className="h-10 w-64 rounded-md border bg-background px-3 text-sm"
        >
          {activeOutlets.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name} ({o.code})
            </option>
          ))}
        </select>
      </div>

      {error && (
        <div className="rounded-lg border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-lg border border-emerald-600/40 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-300">
          {notice}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Add Printer */}
        <Card>
          <CardHeader>
            <CardTitle>Add Printer</CardTitle>
            <CardDescription>
              LAN thermal printers typically listen on port 9100.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleAddPrinter} className="space-y-3">
              <div className="space-y-1">
                <Label htmlFor="printer-name">Printer Name</Label>
                <Input
                  id="printer-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Counter Receipt Printer"
                />
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div className="space-y-1">
                  <Label htmlFor="printer-role">Role</Label>
                  <select
                    id="printer-role"
                    value={role}
                    onChange={(e) => setRole(e.target.value as "RECEIPT" | "KOT")}
                    className="h-10 w-full rounded-md border bg-background px-2 text-sm"
                  >
                    <option value="RECEIPT">Receipt</option>
                    <option value="KOT">KOT</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <Label htmlFor="printer-conn">Connection</Label>
                  <select
                    id="printer-conn"
                    value={connection}
                    onChange={(e) =>
                      setConnection(e.target.value as "LAN" | "AGENT_USB" | "BROWSER")
                    }
                    className="h-10 w-full rounded-md border bg-background px-2 text-sm"
                  >
                    <option value="LAN">LAN (TCP)</option>
                    <option value="AGENT_USB">USB (Agent)</option>
                    <option value="BROWSER">Browser Print</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <Label htmlFor="printer-width">Paper Width</Label>
                  <select
                    id="printer-width"
                    value={paperWidth}
                    onChange={(e) => setPaperWidth(e.target.value as "58" | "80")}
                    className="h-10 w-full rounded-md border bg-background px-2 text-sm"
                  >
                    <option value="80">80 mm</option>
                    <option value="58">58 mm</option>
                  </select>
                </div>
              </div>

              {connection === "LAN" && (
                <div className="grid grid-cols-3 gap-2">
                  <div className="col-span-2 space-y-1">
                    <Label htmlFor="printer-host">IP / Host</Label>
                    <Input
                      id="printer-host"
                      value={host}
                      onChange={(e) => setHost(e.target.value)}
                      placeholder="192.168.1.50"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="printer-port">Port</Label>
                    <Input
                      id="printer-port"
                      type="number"
                      min={1}
                      max={65535}
                      value={port}
                      onChange={(e) => setPort(e.target.value)}
                    />
                  </div>
                </div>
              )}

              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={isDefault}
                  onChange={(e) => setIsDefault(e.target.checked)}
                />
                <span>Set as default {role.toLowerCase()} printer</span>
              </label>

              <Button type="submit" disabled={busy} className="w-full">
                Add Printer
              </Button>
            </form>
          </CardContent>
        </Card>

        {/* Pair Print Agent */}
        <Card>
          <CardHeader>
            <CardTitle>Print Agent Pairing</CardTitle>
            <CardDescription>
              Generate a 6-digit pairing code (valid 10 minutes) for{" "}
              <code>apps/print-agent</code>.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <Button type="button" disabled={busy} onClick={() => void handleGeneratePairCode()}>
              Generate 6-Digit Pairing Code
            </Button>

            {pairCode && (
              <div className="rounded-lg border bg-muted/40 p-4 text-center space-y-1">
                <p className="text-xs uppercase tracking-wider text-muted-foreground">
                  Pairing Code (expires in {Math.floor(pairCode.expiresInSeconds / 60)} min)
                </p>
                <p className="text-3xl font-mono font-bold tracking-widest">
                  {pairCode.code}
                </p>
              </div>
            )}

            <div className="space-y-2">
              <h3 className="text-sm font-semibold">Paired Devices</h3>
              {devices.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No print agents paired to this outlet yet.
                </p>
              ) : (
                <div className="space-y-2">
                  {devices.map((d) => (
                    <div
                      key={d.id}
                      className="flex items-center justify-between rounded-lg border p-3"
                    >
                      <div>
                        <p className="text-sm font-medium">{d.name}</p>
                        <p className="text-xs text-muted-foreground">
                          {d.revokedAt
                            ? "Revoked"
                            : d.lastSeenAt
                              ? `Last seen: ${new Date(d.lastSeenAt).toLocaleString()}`
                              : "Paired (not connected yet)"}
                        </p>
                      </div>
                      {d.revokedAt ? (
                        <Badge variant="secondary">Revoked</Badge>
                      ) : (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={busy}
                          onClick={() => void handleRevokeDevice(d.id)}
                        >
                          Revoke
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Configured Printers List */}
      <Card>
        <CardHeader>
          <CardTitle>Configured Printers</CardTitle>
        </CardHeader>
        <CardContent>
          {printers.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              No printers configured for this outlet yet.
            </p>
          ) : (
            <div className="space-y-2">
              {printers.map((p) => (
                <div
                  key={p.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-sm">{p.name}</span>
                      <Badge variant="outline">{p.role}</Badge>
                      <Badge variant="secondary">{p.connection}</Badge>
                      {p.isDefault && <Badge>Default</Badge>}
                    </div>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {p.paperWidth}mm
                      {p.connection === "LAN" && p.host ? ` · ${p.host}:${p.port}` : ""}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    {!p.isDefault && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() => void handleSetDefault(p.id)}
                      >
                        Set Default
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      onClick={() => void handleTestPrint(p.id)}
                    >
                      Print Test Page
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      onClick={() => void handleArchivePrinter(p.id)}
                    >
                      Archive
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
