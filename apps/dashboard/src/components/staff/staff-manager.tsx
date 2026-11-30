"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  Archive,
  KeyRound,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Users,
} from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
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
import { readApiClientError } from "@/lib/client-error";
import type {
  OutletRecord,
  StaffMemberRecord,
  StaffRoleOption,
  StaffStatus,
} from "@/lib/types";

const USERNAME_REGEX = /^[a-zA-Z0-9._-]{3,60}$/;
const PHONE_REGEX = /^\+?[1-9]\d{7,14}$/;
const PIN_REGEX = /^\d{4,6}$/;

interface StaffManagerProps {
  initialStaff: StaffMemberRecord[];
  roles: StaffRoleOption[];
  outlets: OutletRecord[];
  currentUserId: string;
  currentUserRole: string;
}

interface StaffFormState {
  name: string;
  phone: string;
  username: string;
  roleId: string;
  outletIds: string[];
  pin: string;
  status: StaffStatus;
}

export function StaffManager({
  initialStaff,
  roles,
  outlets,
  currentUserId,
  currentUserRole,
}: StaffManagerProps) {
  const router = useRouter();
  const [staff, setStaff] = useState<StaffMemberRecord[]>(initialStaff);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const [pageNotice, setPageNotice] = useState<string | null>(null);

  const defaultRoleId =
    roles.find((r) => r.name === "Cashier")?.id ?? roles[0]?.id ?? "";

  const [formOpen, setFormOpen] = useState(false);
  const [editingMember, setEditingMember] = useState<StaffMemberRecord | null>(
    null
  );
  const [form, setForm] = useState<StaffFormState>({
    name: "",
    phone: "",
    username: "",
    roleId: defaultRoleId,
    outletIds: [],
    pin: "",
    status: "ACTIVE",
  });
  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const [pinTarget, setPinTarget] = useState<StaffMemberRecord | null>(null);
  const [newPin, setNewPin] = useState("");
  const [pinError, setPinError] = useState<string | null>(null);
  const [isSavingPin, setIsSavingPin] = useState(false);

  const [archiveTarget, setArchiveTarget] = useState<StaffMemberRecord | null>(
    null
  );
  const [archiveError, setArchiveError] = useState<string | null>(null);
  const [isArchiving, setIsArchiving] = useState(false);

  const outletNameById = new Map(outlets.map((o) => [o.id, o.name]));

  function canModifyMember(member: StaffMemberRecord): boolean {
    return member.role.name !== "Owner" || currentUserRole === "Owner";
  }

  async function reloadStaff() {
    setIsRefreshing(true);
    setPageError(null);
    try {
      const response = await fetch("/api/staff", { cache: "no-store" });
      if (response.status === 401) {
        router.replace("/login?expired=1");
        return;
      }
      if (!response.ok) {
        setPageError(
          await readApiClientError(response, "Could not refresh staff list.")
        );
        return;
      }
      const rows = (await response.json()) as StaffMemberRecord[];
      setStaff(rows);
    } catch {
      setPageError("Network error while loading staff.");
    } finally {
      setIsRefreshing(false);
    }
  }

  function openAddDialog() {
    setEditingMember(null);
    setForm({
      name: "",
      phone: "",
      username: "",
      roleId: defaultRoleId,
      outletIds: outlets.length === 1 && outlets[0] ? [outlets[0].id] : [],
      pin: "",
      status: "ACTIVE",
    });
    setFormError(null);
    setFormOpen(true);
  }

  function openEditDialog(member: StaffMemberRecord) {
    setEditingMember(member);
    setForm({
      name: member.name,
      phone: member.phone ?? "",
      username: member.username,
      roleId: member.roleId,
      outletIds: [...member.outletIds],
      pin: "",
      status: member.status,
    });
    setFormError(null);
    setFormOpen(true);
  }

  function toggleOutlet(outletId: string) {
    setForm((prev) => {
      const exists = prev.outletIds.includes(outletId);
      return {
        ...prev,
        outletIds: exists
          ? prev.outletIds.filter((id) => id !== outletId)
          : [...prev.outletIds, outletId],
      };
    });
  }

  async function handleFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSaving) {
      return;
    }
    setFormError(null);
    setPageNotice(null);

    const trimmedName = form.name.trim();
    const trimmedPhone = form.phone.trim();
    const trimmedUsername = form.username.trim();
    const trimmedPin = form.pin.trim();

    if (trimmedName.length < 2) {
      setFormError("Staff name must be at least 2 characters.");
      return;
    }

    if (trimmedPhone.length > 0 && !PHONE_REGEX.test(trimmedPhone)) {
      setFormError(
        "Enter a valid phone number with country code, or leave blank."
      );
      return;
    }

    if (!USERNAME_REGEX.test(trimmedUsername)) {
      setFormError(
        "Username must be 3 to 60 characters using letters, numbers, dots, underscores, or hyphens."
      );
      return;
    }

    if (!form.roleId) {
      setFormError("Please select a role.");
      return;
    }

    if (!editingMember && !PIN_REGEX.test(trimmedPin)) {
      setFormError("PIN must be 4 to 6 digits.");
      return;
    }

    setIsSaving(true);
    try {
      const response = editingMember
        ? await fetch(`/api/staff/${editingMember.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              name: trimmedName,
              phone: trimmedPhone.length > 0 ? trimmedPhone : null,
              username: trimmedUsername,
              roleId: form.roleId,
              outletIds: form.outletIds,
              status: form.status,
            }),
          })
        : await fetch("/api/staff", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              name: trimmedName,
              phone: trimmedPhone.length > 0 ? trimmedPhone : undefined,
              username: trimmedUsername,
              roleId: form.roleId,
              outletIds: form.outletIds,
              pin: trimmedPin,
            }),
          });

      if (response.status === 401) {
        router.replace("/login?expired=1");
        return;
      }

      if (!response.ok) {
        setFormError(
          await readApiClientError(
            response,
            editingMember
              ? "Could not update staff member."
              : "Could not add staff member."
          )
        );
        return;
      }

      const saved = (await response.json()) as StaffMemberRecord;
      setStaff((prev) =>
        editingMember
          ? prev.map((row) => (row.id === saved.id ? saved : row))
          : [...prev, saved]
      );
      setFormOpen(false);
    } catch {
      setFormError("Network error. Please check your connection and try again.");
    } finally {
      setIsSaving(false);
    }
  }

  async function handlePinSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!pinTarget || isSavingPin) {
      return;
    }
    setPinError(null);
    setPageNotice(null);

    const trimmedPin = newPin.trim();
    if (!PIN_REGEX.test(trimmedPin)) {
      setPinError("PIN must be 4 to 6 digits.");
      return;
    }

    setIsSavingPin(true);
    try {
      const response = await fetch(`/api/staff/${pinTarget.id}/pin`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin: trimmedPin }),
      });

      if (response.status === 401) {
        router.replace("/login?expired=1");
        return;
      }

      if (!response.ok) {
        setPinError(
          await readApiClientError(response, "Could not update staff PIN.")
        );
        return;
      }

      setPageNotice(`POS PIN updated for ${pinTarget.name}.`);
      setPinTarget(null);
      setNewPin("");
    } catch {
      setPinError("Network error while updating PIN.");
    } finally {
      setIsSavingPin(false);
    }
  }

  async function handleConfirmArchive() {
    if (!archiveTarget || isArchiving) {
      return;
    }
    setIsArchiving(true);
    setArchiveError(null);
    try {
      const response = await fetch(
        `/api/staff/${archiveTarget.id}/archive`,
        {
          method: "POST",
        }
      );

      if (response.status === 401) {
        router.replace("/login?expired=1");
        return;
      }

      if (!response.ok) {
        setArchiveError(
          await readApiClientError(response, "Could not archive staff member.")
        );
        return;
      }

      setStaff((prev) => prev.filter((row) => row.id !== archiveTarget.id));
      setArchiveTarget(null);
    } catch {
      setArchiveError("Network error while archiving staff member.");
    } finally {
      setIsArchiving(false);
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Staff</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Manage team members, outlet assignments, roles, and POS PINs.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void reloadStaff()}
            disabled={isRefreshing}
          >
            <RefreshCw
              className={`mr-1.5 size-4 ${isRefreshing ? "animate-spin" : ""}`}
            />
            {isRefreshing ? "Refreshing..." : "Refresh"}
          </Button>

          <Button type="button" onClick={openAddDialog}>
            <Plus className="mr-1.5 size-4" />
            Add staff
          </Button>
        </div>
      </div>

      {pageNotice ? (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-800 dark:text-emerald-200">
          {pageNotice}
        </div>
      ) : null}

      {pageError ? (
        <div
          role="alert"
          className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          {pageError}
        </div>
      ) : null}

      {staff.length === 0 ? (
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2 text-muted-foreground">
              <Users className="size-5" />
              <CardTitle>No staff members yet</CardTitle>
            </div>
            <CardDescription>
              Add managers, cashiers, waiters, or kitchen staff and assign them
              to your outlets.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button type="button" onClick={openAddDialog}>
              <Plus className="mr-1.5 size-4" />
              Add your first staff member
            </Button>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="pt-4">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Username</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead>Outlets</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {staff.map((member) => {
                  const canModify = canModifyMember(member);
                  const isSelf = member.id === currentUserId;
                  const outletLabels = member.outletIds
                    .map((id) => outletNameById.get(id))
                    .filter((name): name is string => Boolean(name));

                  return (
                    <TableRow key={member.id}>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <span className="font-medium">{member.name}</span>
                          {isSelf ? (
                            <Badge variant="outline">You</Badge>
                          ) : null}
                        </div>
                        {member.phone ? (
                          <p className="text-xs text-muted-foreground">
                            {member.phone}
                          </p>
                        ) : null}
                      </TableCell>
                      <TableCell className="font-mono text-xs text-muted-foreground">
                        {member.username}
                      </TableCell>
                      <TableCell>
                        <Badge variant="secondary">{member.role.name}</Badge>
                      </TableCell>
                      <TableCell className="max-w-xs text-xs text-muted-foreground">
                        {outletLabels.length > 0
                          ? outletLabels.join(", ")
                          : "No outlets assigned"}
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant={
                            member.status === "ACTIVE" ? "default" : "outline"
                          }
                        >
                          {member.status === "ACTIVE" ? "Active" : "Disabled"}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        {canModify ? (
                          <div className="inline-flex items-center gap-1">
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => openEditDialog(member)}
                            >
                              <Pencil className="mr-1 size-3.5" />
                              Edit
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => {
                                setPinTarget(member);
                                setNewPin("");
                                setPinError(null);
                              }}
                            >
                              <KeyRound className="mr-1 size-3.5" />
                              Reset PIN
                            </Button>
                            {!isSelf ? (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => {
                                  setArchiveError(null);
                                  setArchiveTarget(member);
                                }}
                              >
                                <Archive className="mr-1 size-3.5" />
                                Archive
                              </Button>
                            ) : null}
                          </div>
                        ) : (
                          <span className="text-xs text-muted-foreground">
                            Owner account
                          </span>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {/* Add / Edit Staff Dialog */}
      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {editingMember ? "Edit staff member" : "Add staff member"}
            </DialogTitle>
            <DialogDescription>
              {editingMember
                ? "Update profile details, role, outlet assignments, or status."
                : "Create a team member and assign their POS PIN."}
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleFormSubmit} className="space-y-4" noValidate>
            <div className="space-y-2">
              <Label htmlFor="staff-name">Name</Label>
              <Input
                id="staff-name"
                value={form.name}
                onChange={(event) =>
                  setForm((prev) => ({ ...prev, name: event.target.value }))
                }
                placeholder="Rohan Verma"
                required
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="staff-username">Username</Label>
                <Input
                  id="staff-username"
                  value={form.username}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      username: event.target.value,
                    }))
                  }
                  placeholder="rohan.cashier"
                  required
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="staff-phone">Phone (optional)</Label>
                <Input
                  id="staff-phone"
                  type="tel"
                  value={form.phone}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, phone: event.target.value }))
                  }
                  placeholder="+919876543210"
                />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="staff-role">Role</Label>
                <select
                  id="staff-role"
                  value={form.roleId}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, roleId: event.target.value }))
                  }
                  className="flex h-8 w-full rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  {roles.map((role) => (
                    <option key={role.id} value={role.id}>
                      {role.name}
                    </option>
                  ))}
                </select>
              </div>

              {editingMember ? (
                <div className="space-y-2">
                  <Label htmlFor="staff-status">Status</Label>
                  <select
                    id="staff-status"
                    value={form.status}
                    onChange={(event) =>
                      setForm((prev) => ({
                        ...prev,
                        status: event.target.value as StaffStatus,
                      }))
                    }
                    className="flex h-8 w-full rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                  >
                    <option value="ACTIVE">Active</option>
                    <option value="DISABLED">Disabled</option>
                  </select>
                </div>
              ) : (
                <div className="space-y-2">
                  <Label htmlFor="staff-pin">POS PIN (4–6 digits)</Label>
                  <Input
                    id="staff-pin"
                    type="password"
                    inputMode="numeric"
                    maxLength={6}
                    value={form.pin}
                    onChange={(event) =>
                      setForm((prev) => ({
                        ...prev,
                        pin: event.target.value.replace(/\D/g, "").slice(0, 6),
                      }))
                    }
                    placeholder="1234"
                    required
                  />
                </div>
              )}
            </div>

            <div className="space-y-2">
              <Label>Outlets</Label>
              {outlets.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No active outlets available to assign yet.
                </p>
              ) : (
                <div className="grid max-h-32 gap-2 overflow-y-auto rounded-lg border p-2.5">
                  {outlets.map((outlet) => {
                    const checked = form.outletIds.includes(outlet.id);
                    return (
                      <label
                        key={outlet.id}
                        className="flex cursor-pointer items-center gap-2 text-sm"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleOutlet(outlet.id)}
                          className="size-4 rounded border-input accent-primary"
                        />
                        <span>{outlet.name}</span>
                        <span className="ml-auto font-mono text-xs text-muted-foreground">
                          {outlet.code}
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>

            {formError ? (
              <div
                role="alert"
                className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
              >
                {formError}
              </div>
            ) : null}

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setFormOpen(false)}
                disabled={isSaving}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={isSaving}>
                {isSaving ? (
                  <>
                    <Loader2 className="mr-2 size-4 animate-spin" />
                    Saving...
                  </>
                ) : editingMember ? (
                  "Save changes"
                ) : (
                  "Create staff"
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Reset PIN Dialog */}
      <Dialog
        open={pinTarget !== null}
        onOpenChange={(open) => {
          if (!open) {
            setPinTarget(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Reset POS PIN</DialogTitle>
            <DialogDescription>
              Set a new 4 to 6 digit POS PIN for{" "}
              <span className="font-medium text-foreground">
                {pinTarget?.name}
              </span>
              .
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handlePinSubmit} className="space-y-4" noValidate>
            <div className="space-y-2">
              <Label htmlFor="reset-pin">New PIN</Label>
              <Input
                id="reset-pin"
                type="password"
                inputMode="numeric"
                maxLength={6}
                value={newPin}
                onChange={(event) =>
                  setNewPin(event.target.value.replace(/\D/g, "").slice(0, 6))
                }
                placeholder="2468"
                required
              />
            </div>

            {pinError ? (
              <div
                role="alert"
                className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
              >
                {pinError}
              </div>
            ) : null}

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setPinTarget(null)}
                disabled={isSavingPin}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={isSavingPin}>
                {isSavingPin ? (
                  <>
                    <Loader2 className="mr-2 size-4 animate-spin" />
                    Saving...
                  </>
                ) : (
                  "Update PIN"
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Archive Staff Confirmation */}
      <AlertDialog
        open={archiveTarget !== null}
        onOpenChange={(open) => {
          if (!open) {
            setArchiveTarget(null);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Archive {archiveTarget?.name ?? "staff member"}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              This disables their login and revokes active sessions while
              preserving audit logs.
            </AlertDialogDescription>
          </AlertDialogHeader>

          {archiveError ? (
            <div
              role="alert"
              className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              {archiveError}
            </div>
          ) : null}

          <AlertDialogFooter>
            <AlertDialogCancel disabled={isArchiving}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => void handleConfirmArchive()}
              disabled={isArchiving}
            >
              {isArchiving ? (
                <>
                  <Loader2 className="mr-2 size-4 animate-spin" />
                  Archiving...
                </>
              ) : (
                "Archive staff"
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
