"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChefHat,
  Loader2,
  LogOut,
  SkipForward,
  Store,
  UtensilsCrossed,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type {
  BusinessType,
  OnboardingResponse,
  OnboardingStep,
} from "@/lib/types";
import { cn } from "@/lib/utils";

const STEP_META: Array<{
  step: OnboardingStep;
  title: string;
  description: string;
}> = [
  {
    step: 1,
    title: "Business type & first outlet",
    description: "Tell us how you operate and add your first location.",
  },
  {
    step: 2,
    title: "Tax settings",
    description: "Configure GST billing and service charge defaults.",
  },
  {
    step: 3,
    title: "Menu",
    description: "Add your menu using Excel import, a sample menu, or manual entry.",
  },
  {
    step: 4,
    title: "Add your first staff member",
    description: "Create a login and POS PIN for a team member.",
  },
  {
    step: 5,
    title: "Printer (optional)",
    description: "Connect a receipt printer or virtual test printer.",
  },
  {
    step: 6,
    title: "Take your first order",
    description: "Open the POS with your outlet code and print your first bill.",
  },
];

interface EditableMenuRow {
  category: string;
  name: string;
  priceRupees: string;
}

function getDefaultSampleMenu(businessType: BusinessType): EditableMenuRow[] {
  if (businessType === "CLOUD_KITCHEN") {
    return [
      { category: "Bowls", name: "Paneer Tikka Rice Bowl", priceRupees: "249" },
      { category: "Bowls", name: "Butter Chicken Bowl", priceRupees: "279" },
      { category: "Sides", name: "Masala Fries", priceRupees: "129" },
      { category: "Beverages", name: "Mint Chaas", priceRupees: "79" },
    ];
  }
  if (businessType === "HYBRID") {
    return [
      { category: "Starters", name: "Crispy Veg Spring Roll", priceRupees: "189" },
      { category: "Mains", name: "Dal Makhani Combo", priceRupees: "269" },
      { category: "Breads", name: "Butter Naan", priceRupees: "59" },
      { category: "Beverages", name: "Fresh Lime Soda", priceRupees: "89" },
    ];
  }
  return [
    { category: "Starters", name: "Paneer Tikka", priceRupees: "249" },
    { category: "Mains", name: "Butter Chicken", priceRupees: "329" },
    { category: "Breads", name: "Garlic Naan", priceRupees: "69" },
    { category: "Beverages", name: "Cold Coffee", priceRupees: "149" },
  ];
}

const BUSINESS_TYPES: Array<{
  value: BusinessType;
  label: string;
  hint: string;
  icon: typeof Store;
}> = [
  {
    value: "RESTAURANT",
    label: "Restaurant",
    hint: "Dine-in tables and kitchen display",
    icon: UtensilsCrossed,
  },
  {
    value: "CLOUD_KITCHEN",
    label: "Cloud kitchen",
    hint: "Delivery aggregators and kitchen display",
    icon: ChefHat,
  },
  {
    value: "HYBRID",
    label: "Hybrid",
    hint: "Dine-in tables, delivery, and kitchen",
    icon: Store,
  },
];

const GSTIN_REGEX =
  /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
const USERNAME_REGEX = /^[a-zA-Z0-9._-]{3,60}$/;
const PIN_REGEX = /^\d{4,6}$/;

async function readErrorMessage(
  response: Response,
  fallback: string
): Promise<string> {
  try {
    const body = (await response.json()) as { message?: unknown };
    if (typeof body.message === "string" && body.message.trim().length > 0) {
      return body.message;
    }
  } catch {
    // Ignore non-JSON error responses.
  }
  return fallback;
}

function readBooleanSetting(
  settings: Record<string, unknown> | undefined,
  key: string,
  fallback: boolean
): boolean {
  const val = settings?.[key];
  return typeof val === "boolean" ? val : fallback;
}

function readNumberSetting(
  settings: Record<string, unknown> | undefined,
  key: string,
  fallback: string
): string {
  const val = settings?.[key];
  return typeof val === "number" && Number.isFinite(val)
    ? String(val)
    : fallback;
}

interface OnboardingWizardProps {
  initialData: OnboardingResponse;
  ownerName: string;
  needsCookieSync?: boolean;
}

export function OnboardingWizard({
  initialData,
  ownerName,
  needsCookieSync = false,
}: OnboardingWizardProps) {
  const router = useRouter();
  const [data, setData] = useState<OnboardingResponse>(initialData);
  const [error, setError] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);

  // Step 1 state
  const [outletName, setOutletName] = useState(initialData.outlet?.name ?? "");
  const [businessType, setBusinessType] = useState<BusinessType>(
    initialData.outlet?.businessType ?? "RESTAURANT"
  );
  const [address, setAddress] = useState(initialData.outlet?.address ?? "");

  // Step 2 state
  const [gstin, setGstin] = useState(initialData.outlet?.gstin ?? "");
  const [pricesIncludeGst, setPricesIncludeGst] = useState<boolean>(
    readBooleanSetting(initialData.outlet?.settings, "pricesIncludeGst", false)
  );
  const [serviceChargePercent, setServiceChargePercent] = useState<string>(
    readNumberSetting(
      initialData.outlet?.settings,
      "serviceChargePercent",
      "0"
    )
  );

  // Step 4 state
  const defaultRoleId =
    initialData.roles.find((r) => r.name === "Cashier")?.id ??
    initialData.roles[0]?.id ??
    "";
  const [staffName, setStaffName] = useState("");
  const [staffUsername, setStaffUsername] = useState("");
  const [staffRoleId, setStaffRoleId] = useState(defaultRoleId);
  const [staffPin, setStaffPin] = useState("");

  // Step 3 state (Menu)
  const [menuMode, setMenuMode] = useState<"sample" | "import" | "manual">("sample");
  const [sampleRows, setSampleRows] = useState<EditableMenuRow[]>(() =>
    getDefaultSampleMenu(initialData.outlet?.businessType ?? "RESTAURANT")
  );
  const [manualCategory, setManualCategory] = useState("Mains");
  const [manualName, setManualName] = useState("");
  const [manualPrice, setManualPrice] = useState("199");

  // Step 5 state (Printer)
  const [printerName, setPrinterName] = useState("Receipt Printer");
  const [printerType, setPrinterType] = useState<"VIRTUAL" | "NETWORK_TCP" | "USB_AGENT">("VIRTUAL");
  const [printerWidth, setPrinterWidth] = useState<"80" | "58">("80");
  const [printerHost, setPrinterHost] = useState("");
  const [printerPort, setPrinterPort] = useState("9100");

  useEffect(() => {
    if (!needsCookieSync) {
      return;
    }
    void fetch("/api/onboarding", { method: "GET", cache: "no-store" });
  }, [needsCookieSync]);

  const currentMeta =
    STEP_META.find((item) => item.step === data.currentStep) ?? STEP_META[0];
  const progressPercent = Math.round((data.currentStep / 6) * 100);

  async function handleSignOut() {
    setIsBusy(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      router.replace("/login");
      router.refresh();
    }
  }

  async function patchOnboarding(payload: {
    currentStep?: OnboardingStep;
    completedSteps?: OnboardingStep[];
    skippedSteps?: OnboardingStep[];
  }): Promise<OnboardingResponse | null> {
    const response = await fetch("/api/onboarding", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    if (response.status === 401) {
      router.replace("/login?expired=1");
      return null;
    }

    if (!response.ok) {
      setError(
        await readErrorMessage(response, "Could not update onboarding progress.")
      );
      return null;
    }

    const updated = (await response.json()) as OnboardingResponse;
    setData(updated);
    if (updated.isComplete) {
      router.replace("/app");
      router.refresh();
    }
    return updated;
  }

  async function handleBack() {
    if (isBusy || data.currentStep <= 1) {
      return;
    }
    setError(null);
    setIsBusy(true);
    try {
      const prevStep = (data.currentStep - 1) as OnboardingStep;
      await patchOnboarding({ currentStep: prevStep });
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setIsBusy(false);
    }
  }

  async function handleSkipStep(step: OnboardingStep) {
    if (isBusy) {
      return;
    }
    setError(null);
    setIsBusy(true);
    try {
      const nextSkipped = Array.from(
        new Set([...data.skippedSteps, step])
      ) as OnboardingStep[];
      const nextStep = (step < 6 ? step + 1 : 6) as OnboardingStep;
      await patchOnboarding({
        currentStep: nextStep,
        skippedSteps: nextSkipped,
      });
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setIsBusy(false);
    }
  }

  async function handleSkipAll() {
    if (isBusy) {
      return;
    }
    setError(null);
    setIsBusy(true);
    try {
      await patchOnboarding({
        currentStep: 6,
        skippedSteps: [1, 2, 3, 4, 5, 6],
      });
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setIsBusy(false);
    }
  }

  async function handleStep1Submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isBusy) {
      return;
    }
    setError(null);

    const trimmedName = outletName.trim();
    const trimmedAddress = address.trim();

    if (trimmedName.length < 2) {
      setError("Outlet name must be at least 2 characters.");
      return;
    }
    if (trimmedAddress.length < 3) {
      setError("Please enter the outlet address.");
      return;
    }

    setIsBusy(true);
    try {
      const response = await fetch("/api/onboarding/outlet", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          outletId: data.outlet?.id ?? data.outletId,
          name: trimmedName,
          businessType,
          address: trimmedAddress,
        }),
      });

      if (response.status === 401) {
        router.replace("/login?expired=1");
        return;
      }

      if (!response.ok) {
        setError(
          await readErrorMessage(response, "Could not save outlet details.")
        );
        return;
      }

      const updated = (await response.json()) as OnboardingResponse;
      setData(updated);
    } catch {
      setError("Network error. Please check your connection and try again.");
    } finally {
      setIsBusy(false);
    }
  }

  async function handleStep2Submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isBusy) {
      return;
    }
    setError(null);

    if (!data.outlet?.id && !data.outletId) {
      setError(
        "Create an outlet in Step 1 before configuring tax settings, or skip this step."
      );
      return;
    }

    const normalizedGstin = gstin.trim().toUpperCase();
    if (normalizedGstin.length > 0 && !GSTIN_REGEX.test(normalizedGstin)) {
      setError(
        "Enter a valid 15-character GSTIN (for example, 29ABCDE1234F1Z5) or leave it blank."
      );
      return;
    }

    const parsedCharge = Number(serviceChargePercent);
    if (
      serviceChargePercent.trim() === "" ||
      !Number.isFinite(parsedCharge) ||
      parsedCharge < 0 ||
      parsedCharge > 100
    ) {
      setError("Service charge percentage must be between 0 and 100.");
      return;
    }

    setIsBusy(true);
    try {
      const response = await fetch("/api/onboarding/tax", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          outletId: data.outlet?.id ?? data.outletId,
          gstin: normalizedGstin,
          pricesIncludeGst,
          serviceChargePercent: parsedCharge,
        }),
      });

      if (response.status === 401) {
        router.replace("/login?expired=1");
        return;
      }

      if (!response.ok) {
        setError(
          await readErrorMessage(response, "Could not save tax settings.")
        );
        return;
      }

      const updated = (await response.json()) as OnboardingResponse;
      setData(updated);
    } catch {
      setError("Network error. Please check your connection and try again.");
    } finally {
      setIsBusy(false);
    }
  }

  async function handleStep4Submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isBusy) {
      return;
    }
    setError(null);

    const trimmedName = staffName.trim();
    const trimmedUsername = staffUsername.trim();
    const trimmedPin = staffPin.trim();

    if (trimmedName.length < 2) {
      setError("Staff name must be at least 2 characters.");
      return;
    }
    if (!USERNAME_REGEX.test(trimmedUsername)) {
      setError(
        "Username must be 3 to 60 characters using letters, numbers, dots, underscores, or hyphens."
      );
      return;
    }
    if (!staffRoleId) {
      setError("Please select a role for this staff member.");
      return;
    }
    if (!PIN_REGEX.test(trimmedPin)) {
      setError("PIN must be 4 to 6 digits.");
      return;
    }

    setIsBusy(true);
    try {
      const response = await fetch("/api/onboarding/staff", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: trimmedName,
          username: trimmedUsername,
          roleId: staffRoleId,
          pin: trimmedPin,
          outletId: data.outlet?.id ?? data.outletId,
        }),
      });

      if (response.status === 401) {
        router.replace("/login?expired=1");
        return;
      }

      if (!response.ok) {
        setError(
          await readErrorMessage(response, "Could not create staff member.")
        );
        return;
      }

      const updated = (await response.json()) as OnboardingResponse;
      setData(updated);
      if (updated.isComplete) {
        router.replace("/app");
        router.refresh();
      }
    } catch {
      setError("Network error. Please check your connection and try again.");
    } finally {
      setIsBusy(false);
    }
  }

  async function handleApplyMenuItems(rows: EditableMenuRow[]) {
    if (isBusy) return;
    setError(null);

    const parsedItems = rows
      .map((row) => ({
        category: row.category.trim(),
        name: row.name.trim(),
        pricePaise: Math.round(Number(row.priceRupees) * 100),
      }))
      .filter((row) => row.category.length > 0 && row.name.length > 0 && row.pricePaise >= 100);

    if (parsedItems.length === 0) {
      setError("Please add at least one item with a valid price.");
      return;
    }

    setIsBusy(true);
    try {
      const response = await fetch("/api/onboarding/sample-menu", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          businessType: data.outlet?.businessType ?? "RESTAURANT",
          items: parsedItems,
        }),
      });
      if (response.status === 401) {
        router.replace("/login?expired=1");
        return;
      }
      if (!response.ok) {
        setError(await readErrorMessage(response, "Could not save menu items."));
        return;
      }
      const updated = (await response.json()) as OnboardingResponse;
      setData(updated);
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setIsBusy(false);
    }
  }

  async function handleStep5PrinterSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isBusy) return;
    setError(null);

    if (printerName.trim().length < 2) {
      setError("Printer name must be at least 2 characters.");
      return;
    }

    setIsBusy(true);
    try {
      const response = await fetch("/api/onboarding/printer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: printerName.trim(),
          type: printerType,
          paperWidthMm: Number(printerWidth),
          host: printerType === "NETWORK_TCP" ? printerHost.trim() : undefined,
          port: printerType === "NETWORK_TCP" ? Number(printerPort) || 9100 : undefined,
        }),
      });
      if (response.status === 401) {
        router.replace("/login?expired=1");
        return;
      }
      if (!response.ok) {
        setError(await readErrorMessage(response, "Could not save printer."));
        return;
      }
      const updated = (await response.json()) as OnboardingResponse;
      setData(updated);
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setIsBusy(false);
    }
  }

  async function handleFinishSetup() {
    if (isBusy) return;
    setError(null);
    setIsBusy(true);
    try {
      const nextCompleted = Array.from(
        new Set([...data.completedSteps, 6])
      ) as OnboardingStep[];
      await patchOnboarding({
        currentStep: 6,
        completedSteps: nextCompleted,
      });
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setIsBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-muted/30 px-4 py-8">
      <div className="w-full max-w-2xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm font-medium text-muted-foreground">
              Welcome, {ownerName}
            </p>
            <h1 className="text-2xl font-semibold tracking-tight">
              Set up your restaurant
            </h1>
          </div>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={handleSkipAll}
              disabled={isBusy}
            >
              Skip setup
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleSignOut}
              disabled={isBusy}
            >
              <LogOut className="mr-1.5 size-3.5" />
              Sign out
            </Button>
          </div>
        </div>

        {/* Progress Bar */}
        <div className="space-y-3">
          <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
            <span>Step {data.currentStep} of 6</span>
            <span>{progressPercent}%</span>
          </div>
          <div
            role="progressbar"
            aria-label="Onboarding progress"
            aria-valuemin={1}
            aria-valuemax={6}
            aria-valuenow={data.currentStep}
            className="h-2 w-full overflow-hidden rounded-full bg-muted"
          >
            <div
              className="h-full rounded-full bg-primary transition-all duration-300"
              style={{ width: `${progressPercent}%` }}
            />
          </div>

          <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
            {STEP_META.map((item) => {
              const isCompleted = data.completedSteps.includes(item.step);
              const isSkipped = data.skippedSteps.includes(item.step);
              const isCurrent = data.currentStep === item.step;

              return (
                <div
                  key={item.step}
                  className={cn(
                    "flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs",
                    isCurrent
                      ? "border-primary bg-card font-medium text-foreground"
                      : "border-transparent bg-muted/60 text-muted-foreground"
                  )}
                >
                  <span
                    className={cn(
                      "flex size-4 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold",
                      isCompleted
                        ? "bg-primary text-primary-foreground"
                        : isCurrent
                          ? "bg-primary/15 text-primary"
                          : "bg-muted-foreground/20 text-muted-foreground"
                    )}
                  >
                    {isCompleted ? <Check className="size-2.5" /> : item.step}
                  </span>
                  <span className="truncate">{item.title}</span>
                  {isSkipped ? (
                    <Badge variant="outline" className="ml-auto hidden sm:inline-flex">
                      Skipped
                    </Badge>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>

        <Card className="shadow-sm">
          <CardHeader>
            <CardTitle>{currentMeta.title}</CardTitle>
            <CardDescription>{currentMeta.description}</CardDescription>
          </CardHeader>

          {data.currentStep === 1 ? (
            <form onSubmit={handleStep1Submit} noValidate>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <Label>Business type</Label>
                  <div className="grid gap-3 sm:grid-cols-3">
                    {BUSINESS_TYPES.map((option) => {
                      const Icon = option.icon;
                      const selected = businessType === option.value;
                      return (
                        <button
                          key={option.value}
                          type="button"
                          aria-pressed={selected}
                          onClick={() => setBusinessType(option.value)}
                          className={cn(
                            "flex flex-col items-start gap-1.5 rounded-lg border p-3 text-left transition-colors",
                            selected
                              ? "border-primary bg-primary/5 ring-1 ring-primary"
                              : "border-border hover:bg-muted/50"
                          )}
                        >
                          <Icon className="size-4 text-primary" />
                          <span className="text-sm font-medium">
                            {option.label}
                          </span>
                          <span className="text-xs text-muted-foreground">
                            {option.hint}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="outletName">Outlet name</Label>
                  <Input
                    id="outletName"
                    name="outletName"
                    type="text"
                    placeholder="Indiranagar Kitchen"
                    value={outletName}
                    onChange={(event) => setOutletName(event.target.value)}
                    required
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="outletAddress">Outlet address</Label>
                  <Input
                    id="outletAddress"
                    name="outletAddress"
                    type="text"
                    placeholder="100 Feet Road, Indiranagar, Bengaluru"
                    value={address}
                    onChange={(event) => setAddress(event.target.value)}
                    required
                  />
                </div>

                {error ? (
                  <div
                    role="alert"
                    className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
                  >
                    {error}
                  </div>
                ) : null}
              </CardContent>

              <CardFooter className="justify-between gap-2">
                <Button type="button" variant="outline" disabled>
                  <ArrowLeft className="mr-1.5 size-4" />
                  Back
                </Button>

                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => void handleSkipStep(1)}
                    disabled={isBusy}
                  >
                    Skip step
                  </Button>
                  <Button type="submit" disabled={isBusy}>
                    {isBusy ? (
                      <>
                        <Loader2 className="mr-2 size-4 animate-spin" />
                        Saving...
                      </>
                    ) : (
                      <>
                        Next
                        <ArrowRight className="ml-1.5 size-4" />
                      </>
                    )}
                  </Button>
                </div>
              </CardFooter>
            </form>
          ) : null}

          {data.currentStep === 2 ? (
            <form onSubmit={handleStep2Submit} noValidate>
              <CardContent className="space-y-4">
                {!data.outlet?.id && !data.outletId ? (
                  <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-200">
                    You skipped creating an outlet in Step 1. Go back to create
                    an outlet first, or skip tax settings for now.
                  </div>
                ) : null}

                <div className="space-y-2">
                  <Label htmlFor="gstin">GSTIN (optional)</Label>
                  <Input
                    id="gstin"
                    name="gstin"
                    type="text"
                    placeholder="29ABCDE1234F1Z5"
                    maxLength={15}
                    value={gstin}
                    onChange={(event) =>
                      setGstin(event.target.value.toUpperCase())
                    }
                  />
                  <p className="text-xs text-muted-foreground">
                    15-character GST identification number printed on bills.
                  </p>
                </div>

                <div className="space-y-2">
                  <Label>Menu prices include GST?</Label>
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      aria-pressed={pricesIncludeGst}
                      onClick={() => setPricesIncludeGst(true)}
                      className={cn(
                        "rounded-lg border px-3 py-2 text-sm font-medium transition-colors",
                        pricesIncludeGst
                          ? "border-primary bg-primary/5 ring-1 ring-primary"
                          : "border-border hover:bg-muted/50"
                      )}
                    >
                      Yes, GST included
                    </button>
                    <button
                      type="button"
                      aria-pressed={!pricesIncludeGst}
                      onClick={() => setPricesIncludeGst(false)}
                      className={cn(
                        "rounded-lg border px-3 py-2 text-sm font-medium transition-colors",
                        !pricesIncludeGst
                          ? "border-primary bg-primary/5 ring-1 ring-primary"
                          : "border-border hover:bg-muted/50"
                      )}
                    >
                      No, added at billing
                    </button>
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="serviceChargePercent">
                    Service charge (%)
                  </Label>
                  <Input
                    id="serviceChargePercent"
                    name="serviceChargePercent"
                    type="number"
                    min={0}
                    max={100}
                    step="0.5"
                    value={serviceChargePercent}
                    onChange={(event) =>
                      setServiceChargePercent(event.target.value)
                    }
                    required
                  />
                </div>

                {error ? (
                  <div
                    role="alert"
                    className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
                  >
                    {error}
                  </div>
                ) : null}
              </CardContent>

              <CardFooter className="justify-between gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleBack}
                  disabled={isBusy}
                >
                  <ArrowLeft className="mr-1.5 size-4" />
                  Back
                </Button>

                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => void handleSkipStep(2)}
                    disabled={isBusy}
                  >
                    Skip step
                  </Button>
                  <Button type="submit" disabled={isBusy}>
                    {isBusy ? (
                      <>
                        <Loader2 className="mr-2 size-4 animate-spin" />
                        Saving...
                      </>
                    ) : (
                      <>
                        Next
                        <ArrowRight className="ml-1.5 size-4" />
                      </>
                    )}
                  </Button>
                </div>
              </CardFooter>
            </form>
          ) : null}

          {data.currentStep === 3 ? (
            <>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setMenuMode("sample")}
                    className={cn(
                      "rounded-lg border px-3 py-2 text-xs font-medium transition-colors sm:text-sm",
                      menuMode === "sample"
                        ? "border-primary bg-primary/5 ring-1 ring-primary"
                        : "border-border hover:bg-muted/50"
                    )}
                  >
                    Use a sample menu
                  </button>
                  <button
                    type="button"
                    onClick={() => setMenuMode("import")}
                    className={cn(
                      "rounded-lg border px-3 py-2 text-xs font-medium transition-colors sm:text-sm",
                      menuMode === "import"
                        ? "border-primary bg-primary/5 ring-1 ring-primary"
                        : "border-border hover:bg-muted/50"
                    )}
                  >
                    Import from Excel
                  </button>
                  <button
                    type="button"
                    onClick={() => setMenuMode("manual")}
                    className={cn(
                      "rounded-lg border px-3 py-2 text-xs font-medium transition-colors sm:text-sm",
                      menuMode === "manual"
                        ? "border-primary bg-primary/5 ring-1 ring-primary"
                        : "border-border hover:bg-muted/50"
                    )}
                  >
                    Add items manually
                  </button>
                </div>

                {menuMode === "sample" ? (
                  <div className="space-y-3">
                    <p className="text-xs text-muted-foreground">
                      Pre-filled for{" "}
                      <strong>{data.outlet?.businessType ?? "RESTAURANT"}</strong>.
                      Edit names or prices below before saving:
                    </p>
                    <div className="space-y-2">
                      {sampleRows.map((row, idx) => (
                        <div key={idx} className="grid grid-cols-12 gap-2">
                          <Input
                            aria-label={`Category ${idx + 1}`}
                            value={row.category}
                            onChange={(e) => {
                              const next = [...sampleRows];
                              next[idx] = { ...row, category: e.target.value };
                              setSampleRows(next);
                            }}
                            placeholder="Category"
                            className="col-span-4"
                          />
                          <Input
                            aria-label={`Item name ${idx + 1}`}
                            value={row.name}
                            onChange={(e) => {
                              const next = [...sampleRows];
                              next[idx] = { ...row, name: e.target.value };
                              setSampleRows(next);
                            }}
                            placeholder="Item name"
                            className="col-span-5"
                          />
                          <Input
                            aria-label={`Price ${idx + 1}`}
                            type="number"
                            min={1}
                            value={row.priceRupees}
                            onChange={(e) => {
                              const next = [...sampleRows];
                              next[idx] = { ...row, priceRupees: e.target.value };
                              setSampleRows(next);
                            }}
                            placeholder="₹"
                            className="col-span-3"
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}

                {menuMode === "import" ? (
                  <div className="space-y-3 rounded-lg border bg-muted/30 p-4">
                    <p className="text-sm font-medium">
                      Bulk import your menu from Excel (.xlsx)
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Open the Excel importer in a new tab, upload your sheet, and
                      then continue here.
                    </p>
                    <a
                      href="/app/menu/import"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center rounded-md border bg-background px-3 py-1.5 text-xs font-medium hover:bg-muted"
                    >
                      Open Excel Menu Importer ↗
                    </a>
                  </div>
                ) : null}

                {menuMode === "manual" ? (
                  <div className="space-y-3 rounded-lg border bg-muted/30 p-4">
                    <p className="text-xs text-muted-foreground">
                      Quickly add your first menu item now (you can add more from
                      Menu anytime):
                    </p>
                    <div className="grid grid-cols-12 gap-2">
                      <Input
                        value={manualCategory}
                        onChange={(e) => setManualCategory(e.target.value)}
                        placeholder="Category"
                        className="col-span-4"
                      />
                      <Input
                        value={manualName}
                        onChange={(e) => setManualName(e.target.value)}
                        placeholder="Item name"
                        className="col-span-5"
                      />
                      <Input
                        type="number"
                        min={1}
                        value={manualPrice}
                        onChange={(e) => setManualPrice(e.target.value)}
                        placeholder="₹"
                        className="col-span-3"
                      />
                    </div>
                  </div>
                ) : null}

                {error ? (
                  <div
                    role="alert"
                    className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
                  >
                    {error}
                  </div>
                ) : null}
              </CardContent>

              <CardFooter className="justify-between gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleBack}
                  disabled={isBusy}
                >
                  <ArrowLeft className="mr-1.5 size-4" />
                  Back
                </Button>

                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => void handleSkipStep(3)}
                    disabled={isBusy}
                  >
                    <SkipForward className="mr-1.5 size-4" />
                    Skip
                  </Button>
                  {menuMode === "sample" ? (
                    <Button
                      type="button"
                      onClick={() => void handleApplyMenuItems(sampleRows)}
                      disabled={isBusy}
                    >
                      {isBusy ? (
                        <>
                          <Loader2 className="mr-2 size-4 animate-spin" />
                          Saving menu...
                        </>
                      ) : (
                        <>
                          Use sample menu &amp; continue
                          <ArrowRight className="ml-1.5 size-4" />
                        </>
                      )}
                    </Button>
                  ) : menuMode === "manual" ? (
                    <Button
                      type="button"
                      onClick={() =>
                        void handleApplyMenuItems([
                          {
                            category: manualCategory,
                            name: manualName,
                            priceRupees: manualPrice,
                          },
                        ])
                      }
                      disabled={isBusy}
                    >
                      Save item &amp; continue
                      <ArrowRight className="ml-1.5 size-4" />
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      onClick={() =>
                        void patchOnboarding({
                          currentStep: 4,
                          completedSteps: Array.from(
                            new Set([...data.completedSteps, 3])
                          ) as OnboardingStep[],
                        })
                      }
                      disabled={isBusy}
                    >
                      Continue
                      <ArrowRight className="ml-1.5 size-4" />
                    </Button>
                  )}
                </div>
              </CardFooter>
            </>
          ) : null}

          {data.currentStep === 4 ? (
            <form onSubmit={handleStep4Submit} noValidate>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="staffName">Staff member name</Label>
                  <Input
                    id="staffName"
                    name="staffName"
                    type="text"
                    placeholder="Rohan Verma"
                    value={staffName}
                    onChange={(event) => setStaffName(event.target.value)}
                    required
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="staffUsername">Username</Label>
                  <Input
                    id="staffUsername"
                    name="staffUsername"
                    type="text"
                    placeholder="rohan.cashier"
                    value={staffUsername}
                    onChange={(event) => setStaffUsername(event.target.value)}
                    required
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="staffRoleId">Role</Label>
                  <select
                    id="staffRoleId"
                    name="staffRoleId"
                    value={staffRoleId}
                    onChange={(event) => setStaffRoleId(event.target.value)}
                    className="flex h-8 w-full rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                    required
                  >
                    {data.roles.map((role) => (
                      <option key={role.id} value={role.id}>
                        {role.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="staffPin">POS PIN (4 to 6 digits)</Label>
                  <Input
                    id="staffPin"
                    name="staffPin"
                    type="password"
                    inputMode="numeric"
                    maxLength={6}
                    placeholder="1234"
                    value={staffPin}
                    onChange={(event) =>
                      setStaffPin(
                        event.target.value.replace(/\D/g, "").slice(0, 6)
                      )
                    }
                    required
                  />
                  <p className="text-xs text-muted-foreground">
                    Used by floor staff to sign in on the POS terminal.
                  </p>
                </div>

                {error ? (
                  <div
                    role="alert"
                    className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
                  >
                    {error}
                  </div>
                ) : null}
              </CardContent>

              <CardFooter className="justify-between gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleBack}
                  disabled={isBusy}
                >
                  <ArrowLeft className="mr-1.5 size-4" />
                  Back
                </Button>

                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => void handleSkipStep(4)}
                    disabled={isBusy}
                  >
                    Skip step
                  </Button>
                  <Button type="submit" disabled={isBusy}>
                    {isBusy ? (
                      <>
                        <Loader2 className="mr-2 size-4 animate-spin" />
                        Finishing...
                      </>
                    ) : (
                      <>
                        Next
                        <ArrowRight className="ml-1.5 size-4" />
                      </>
                    )}
                  </Button>
                </div>
              </CardFooter>
            </form>
          ) : null}

          {data.currentStep === 5 ? (
            <form onSubmit={handleStep5PrinterSubmit} noValidate>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="printerName">Printer name</Label>
                  <Input
                    id="printerName"
                    value={printerName}
                    onChange={(e) => setPrinterName(e.target.value)}
                    placeholder="Receipt Printer"
                    required
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-2">
                    <Label htmlFor="printerType">Connection type</Label>
                    <select
                      id="printerType"
                      value={printerType}
                      onChange={(e) =>
                        setPrinterType(
                          e.target.value as "VIRTUAL" | "NETWORK_TCP" | "USB_AGENT"
                        )
                      }
                      className="flex h-8 w-full rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm"
                    >
                      <option value="VIRTUAL">Virtual Printer (for testing)</option>
                      <option value="NETWORK_TCP">Network LAN (TCP)</option>
                      <option value="USB_AGENT">USB Print Agent</option>
                    </select>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="printerWidth">Paper width</Label>
                    <select
                      id="printerWidth"
                      value={printerWidth}
                      onChange={(e) =>
                        setPrinterWidth(e.target.value as "80" | "58")
                      }
                      className="flex h-8 w-full rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm"
                    >
                      <option value="80">80 mm</option>
                      <option value="58">58 mm</option>
                    </select>
                  </div>
                </div>

                {printerType === "NETWORK_TCP" ? (
                  <div className="grid grid-cols-3 gap-3">
                    <div className="col-span-2 space-y-2">
                      <Label htmlFor="printerHost">Printer IP address</Label>
                      <Input
                        id="printerHost"
                        value={printerHost}
                        onChange={(e) => setPrinterHost(e.target.value)}
                        placeholder="192.168.1.50"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="printerPort">Port</Label>
                      <Input
                        id="printerPort"
                        value={printerPort}
                        onChange={(e) => setPrinterPort(e.target.value)}
                        placeholder="9100"
                      />
                    </div>
                  </div>
                ) : null}

                {error ? (
                  <div
                    role="alert"
                    className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
                  >
                    {error}
                  </div>
                ) : null}
              </CardContent>

              <CardFooter className="justify-between gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleBack}
                  disabled={isBusy}
                >
                  <ArrowLeft className="mr-1.5 size-4" />
                  Back
                </Button>

                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => void handleSkipStep(5)}
                    disabled={isBusy}
                  >
                    Skip step
                  </Button>
                  <Button type="submit" disabled={isBusy}>
                    {isBusy ? (
                      <>
                        <Loader2 className="mr-2 size-4 animate-spin" />
                        Saving...
                      </>
                    ) : (
                      <>
                        Save printer
                        <ArrowRight className="ml-1.5 size-4" />
                      </>
                    )}
                  </Button>
                </div>
              </CardFooter>
            </form>
          ) : null}

          {data.currentStep === 6 ? (
            <>
              <CardContent className="space-y-4">
                <div className="rounded-lg border bg-muted/30 p-5 text-center space-y-3">
                  <p className="text-sm text-muted-foreground">
                    Your outlet code is:
                  </p>
                  <p className="text-2xl font-bold tracking-widest text-foreground">
                    {data.outlet?.code ?? "------"}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Open the POS in a new tab with your outlet code pre-filled,
                    sign in with your staff PIN, and print your first bill.
                  </p>
                  <div className="pt-2">
                    <a
                      href={`${(process.env.NEXT_PUBLIC_POS_URL || "http://localhost:5173").replace(/\/+$/, "")}?outlet=${encodeURIComponent(data.outlet?.code ?? "")}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center justify-center rounded-lg bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground hover:opacity-90"
                    >
                      Open POS in new tab ↗
                    </a>
                  </div>
                </div>

                {error ? (
                  <div
                    role="alert"
                    className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
                  >
                    {error}
                  </div>
                ) : null}
              </CardContent>

              <CardFooter className="justify-between gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleBack}
                  disabled={isBusy}
                >
                  <ArrowLeft className="mr-1.5 size-4" />
                  Back
                </Button>

                <Button
                  type="button"
                  onClick={() => void handleFinishSetup()}
                  disabled={isBusy}
                >
                  {isBusy ? (
                    <>
                      <Loader2 className="mr-2 size-4 animate-spin" />
                      Finishing...
                    </>
                  ) : (
                    <>
                      Finish setup &amp; go to dashboard
                      <Check className="ml-1.5 size-4" />
                    </>
                  )}
                </Button>
              </CardFooter>
            </>
          ) : null}
        </Card>
      </div>
    </main>
  );
}
