"use client";

import { useMemo, useState, type ChangeEvent, type DragEvent } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  RotateCcw,
  UploadCloud,
} from "lucide-react";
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { readApiClientError } from "@/lib/client-error";
import type {
  ConfirmImportResponse,
  ImportRowStatus,
  PreviewImportResponse,
} from "@/lib/types";
import { cn } from "@/lib/utils";

const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
const MAX_IMPORT_ROWS = 2000;

type WizardStep = 1 | 2 | 3;
type RowFilter = "ALL" | ImportRowStatus;

export function MenuImportWizard() {
  const [step, setStep] = useState<WizardStep>(1);
  const [isDragging, setIsDragging] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [selectedFileName, setSelectedFileName] = useState<string>("");

  const [preview, setPreview] = useState<PreviewImportResponse | null>(null);
  const [rowFilter, setRowFilter] = useState<RowFilter>("ALL");
  const [skipErrors, setSkipErrors] = useState(false);

  const [isConfirming, setIsConfirming] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [confirmResult, setConfirmResult] =
    useState<ConfirmImportResponse | null>(null);

  const filteredRows = useMemo(() => {
    if (!preview) return [];
    if (rowFilter === "ALL") return preview.rows;
    return preview.rows.filter((r) => r.status === rowFilter);
  }, [preview, rowFilter]);

  async function processFile(file: File) {
    setUploadError(null);
    const lowerName = file.name.toLowerCase();
    if (!lowerName.endsWith(".xlsx") && !lowerName.endsWith(".csv")) {
      setUploadError("Please upload an .xlsx or .csv file.");
      return;
    }
    if (file.size === 0) {
      setUploadError("The selected file is empty.");
      return;
    }
    if (file.size > MAX_IMPORT_BYTES) {
      setUploadError("File exceeds the 5 MB maximum size limit.");
      return;
    }

    setSelectedFileName(file.name);
    setIsUploading(true);

    try {
      const formData = new FormData();
      formData.append("file", file);

      const response = await fetch("/api/menu/import/preview", {
        method: "POST",
        body: formData,
      });

      if (!response.ok) {
        setUploadError(
          await readApiClientError(response, "Could not validate import file.")
        );
        return;
      }

      const data = (await response.json()) as PreviewImportResponse;
      setPreview(data);
      setRowFilter("ALL");
      setSkipErrors(false);
      setConfirmError(null);
      setStep(2);
    } catch {
      setUploadError("Unable to reach the server. Please try again.");
    } finally {
      setIsUploading(false);
    }
  }

  function handleFileInputChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) {
      void processFile(file);
    }
    e.target.value = "";
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void processFile(file);
    }
  }

  function restartToStep1() {
    setStep(1);
    setPreview(null);
    setConfirmResult(null);
    setUploadError(null);
    setConfirmError(null);
    setSkipErrors(false);
  }

  async function handleConfirm() {
    if (!preview) return;
    setIsConfirming(true);
    setConfirmError(null);

    try {
      const query = skipErrors ? "?skipErrors=true" : "";
      const response = await fetch(
        `/api/menu/import/${preview.jobId}/confirm${query}`,
        { method: "POST" }
      );

      if (!response.ok) {
        setConfirmError(
          await readApiClientError(response, "Could not confirm menu import.")
        );
        return;
      }

      const result = (await response.json()) as ConfirmImportResponse;
      setConfirmResult(result);
      setStep(3);
    } catch {
      setConfirmError("Unable to reach the server. Please try again.");
    } finally {
      setIsConfirming(false);
    }
  }

  const hasErrors = (preview?.summary.errors ?? 0) > 0;
  const confirmDisabled =
    isConfirming || !preview || (hasErrors && !skipErrors);

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">
          Import & export menu
        </h1>
        <p className="text-sm text-muted-foreground">
          Bulk upload dishes, variants, and channel prices from Excel or CSV, or
          export your current menu.
        </p>
      </div>

      {/* Stepper */}
      <ol className="grid gap-2 sm:grid-cols-3">
        {[
          { num: 1, title: "1. Template & upload" },
          { num: 2, title: "2. Preview & validate" },
          { num: 3, title: "3. Complete" },
        ].map((item) => (
          <li
            key={item.num}
            className={cn(
              "rounded-lg border px-4 py-2.5 text-sm font-medium",
              step === item.num
                ? "border-primary bg-primary/10 text-primary"
                : step > item.num
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                  : "text-muted-foreground"
            )}
          >
            {item.title}
          </li>
        ))}
      </ol>

      {/* Step 1: Download / Export / Upload */}
      {step === 1 && (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Download template</CardTitle>
                <CardDescription>
                  Includes 3 example rows, your active sales channel columns,
                  and an instructions sheet.
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-wrap gap-2">
                <a href="/api/menu/import/template?format=xlsx" download>
                  <Button type="button" variant="outline" size="sm">
                    <Download className="mr-1.5 size-4" />
                    Template (.xlsx)
                  </Button>
                </a>
                <a href="/api/menu/import/template?format=csv" download>
                  <Button type="button" variant="outline" size="sm">
                    <Download className="mr-1.5 size-4" />
                    Template (.csv)
                  </Button>
                </a>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base">Export current menu</CardTitle>
                <CardDescription>
                  Download all active items, variants, and channel prices in the
                  import template format.
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-wrap gap-2">
                <a href="/api/menu/export?format=xlsx" download>
                  <Button type="button" variant="outline" size="sm">
                    <FileSpreadsheet className="mr-1.5 size-4" />
                    Export (.xlsx)
                  </Button>
                </a>
                <a href="/api/menu/export?format=csv" download>
                  <Button type="button" variant="outline" size="sm">
                    <FileSpreadsheet className="mr-1.5 size-4" />
                    Export (.csv)
                  </Button>
                </a>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Upload menu file</CardTitle>
              <CardDescription>
                Maximum file size: <strong>5 MB</strong> · Maximum rows:{" "}
                <strong>{MAX_IMPORT_ROWS.toLocaleString("en-IN")} rows</strong>.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {uploadError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive"
                >
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                  <span>{uploadError}</span>
                </div>
              )}

              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={handleDrop}
                className={cn(
                  "flex flex-col items-center justify-center rounded-lg border-2 border-dashed p-10 text-center transition-colors",
                  isDragging
                    ? "border-primary bg-primary/5"
                    : "border-muted-foreground/25"
                )}
              >
                {isUploading ? (
                  <div className="space-y-2">
                    <Loader2 className="mx-auto size-8 animate-spin text-primary" />
                    <p className="text-sm font-medium">
                      Validating {selectedFileName}...
                    </p>
                  </div>
                ) : (
                  <>
                    <UploadCloud className="mb-3 size-9 text-muted-foreground" />
                    <p className="text-sm font-medium">
                      Drag and drop your .xlsx or .csv file here
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Up to 5 MB and {MAX_IMPORT_ROWS.toLocaleString("en-IN")}{" "}
                      rows. Preview runs before any changes are saved.
                    </p>
                    <label className="mt-4 inline-flex cursor-pointer items-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">
                      Choose file
                      <input
                        type="file"
                        accept=".xlsx,.csv"
                        onChange={handleFileInputChange}
                        className="sr-only"
                        aria-label="Upload menu file"
                      />
                    </label>
                  </>
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Step 2: Preview & Confirm */}
      {step === 2 && preview && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-sm font-medium">
                Preview for <span className="font-semibold">{selectedFileName}</span>
              </p>
              <p className="text-xs text-muted-foreground">
                Limits: max 5 MB · max {MAX_IMPORT_ROWS.toLocaleString("en-IN")}{" "}
                rows. No menu changes have been saved yet.
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={restartToStep1}
              disabled={isConfirming}
            >
              <RotateCcw className="mr-1.5 size-4" />
              Upload a corrected file
            </Button>
          </div>

          {/* Summary Cards */}
          <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {[
              {
                label: "Categories to create",
                value: preview.summary.categoriesToCreate,
              },
              { label: "Items to create", value: preview.summary.itemsToCreate },
              { label: "Items to update", value: preview.summary.itemsToUpdate },
              {
                label: "Variants to create",
                value: preview.summary.variantsToCreate,
              },
              {
                label: "Errors",
                value: preview.summary.errors,
                tone: preview.summary.errors > 0 ? "text-destructive" : "",
              },
              {
                label: "Warnings",
                value: preview.summary.warnings,
                tone: preview.summary.warnings > 0 ? "text-amber-600" : "",
              },
            ].map((stat) => (
              <Card key={stat.label}>
                <CardContent className="p-4">
                  <p className="text-xs text-muted-foreground">{stat.label}</p>
                  <p className={cn("mt-1 text-2xl font-bold", stat.tone)}>
                    {stat.value}
                  </p>
                </CardContent>
              </Card>
            ))}
          </div>

          {confirmError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive"
            >
              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              <span>{confirmError}</span>
            </div>
          )}

          {/* Row Filters & Table */}
          <Card>
            <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <CardTitle className="text-base">
                Rows ({filteredRows.length})
              </CardTitle>
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    { id: "ALL", label: `All (${preview.rows.length})` },
                    {
                      id: "OK",
                      label: `OK (${preview.rows.filter((r) => r.status === "OK").length})`,
                    },
                    {
                      id: "WARNING",
                      label: `Warnings (${preview.summary.warnings})`,
                    },
                    {
                      id: "ERROR",
                      label: `Errors (${preview.summary.errors})`,
                    },
                  ] as const
                ).map((f) => (
                  <Button
                    key={f.id}
                    type="button"
                    size="xs"
                    variant={rowFilter === f.id ? "default" : "outline"}
                    onClick={() => setRowFilter(f.id)}
                  >
                    {f.label}
                  </Button>
                ))}
              </div>
            </CardHeader>
            <CardContent className="max-h-96 overflow-y-auto p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-24">Row #</TableHead>
                    <TableHead className="w-28">Status</TableHead>
                    <TableHead>Messages</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredRows.map((row) => (
                    <TableRow
                      key={row.rowNumber}
                      className={cn(
                        row.status === "ERROR" && "bg-destructive/10",
                        row.status === "WARNING" && "bg-amber-500/10"
                      )}
                    >
                      <TableCell className="font-mono text-xs">
                        {row.rowNumber}
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant={
                            row.status === "ERROR"
                              ? "destructive"
                              : row.status === "WARNING"
                                ? "outline"
                                : "secondary"
                          }
                        >
                          {row.status}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-xs">
                        {row.messages.length > 0
                          ? row.messages.join(" · ")
                          : "Ready to import"}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          {/* Confirm Bar */}
          <Card>
            <CardContent className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                {hasErrors ? (
                  <label className="flex items-center gap-2 text-sm font-medium">
                    <input
                      type="checkbox"
                      checked={skipErrors}
                      onChange={(e) => setSkipErrors(e.target.checked)}
                      disabled={isConfirming}
                      className="size-4 rounded border-input"
                    />
                    <span>
                      Skip {preview.summary.errors} row(s) with errors and
                      import valid rows only
                    </span>
                  </label>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    All rows passed validation. Ready to apply in one
                    transaction.
                  </p>
                )}
              </div>

              <Button
                type="button"
                onClick={() => void handleConfirm()}
                disabled={confirmDisabled}
              >
                {isConfirming ? (
                  <>
                    <Loader2 className="mr-1.5 size-4 animate-spin" />
                    Applying menu changes...
                  </>
                ) : (
                  <>
                    Confirm import
                    <ArrowRight className="ml-1.5 size-4" />
                  </>
                )}
              </Button>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Step 3: Result */}
      {step === 3 && confirmResult && (
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2 text-emerald-600">
              <CheckCircle2 className="size-6" />
              <CardTitle>Menu import complete</CardTitle>
            </div>
            <CardDescription>
              Your menu changes have been applied and synced across outlets.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="grid gap-3 sm:grid-cols-4">
              <div className="rounded-md border p-3">
                <p className="text-xs text-muted-foreground">
                  Categories created
                </p>
                <p className="mt-1 text-xl font-bold">
                  {confirmResult.summary.categoriesToCreate}
                </p>
              </div>
              <div className="rounded-md border p-3">
                <p className="text-xs text-muted-foreground">Items created</p>
                <p className="mt-1 text-xl font-bold">
                  {confirmResult.summary.itemsToCreate}
                </p>
              </div>
              <div className="rounded-md border p-3">
                <p className="text-xs text-muted-foreground">Items updated</p>
                <p className="mt-1 text-xl font-bold">
                  {confirmResult.summary.itemsToUpdate}
                </p>
              </div>
              <div className="rounded-md border p-3">
                <p className="text-xs text-muted-foreground">
                  Variants created
                </p>
                <p className="mt-1 text-xl font-bold">
                  {confirmResult.summary.variantsToCreate}
                </p>
              </div>
            </div>

            {confirmResult.skippedErrorRows.length > 0 && (
              <div className="rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-xs">
                <p className="font-semibold">
                  Skipped {confirmResult.skippedErrorRows.length} error row(s):
                </p>
                <ul className="mt-1 list-disc pl-4">
                  {confirmResult.skippedErrorRows.map((r) => (
                    <li key={r.rowNumber}>
                      Row {r.rowNumber}: {r.messages.join("; ")}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              <Link href="/app/menu">
                <Button type="button">
                  View menu
                  <ArrowRight className="ml-1.5 size-4" />
                </Button>
              </Link>
              <Button
                type="button"
                variant="outline"
                onClick={restartToStep1}
              >
                Import another file
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
