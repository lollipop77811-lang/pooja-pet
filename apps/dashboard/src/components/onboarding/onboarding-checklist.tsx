import Link from "next/link";
import { CheckCircle2, Circle } from "lucide-react";
import type { OnboardingChecklistResponse } from "@/lib/types";

export function OnboardingChecklist({
  checklist,
}: {
  checklist: OnboardingChecklistResponse;
}) {
  if (checklist.allDone) {
    return null;
  }

  const posUrl = `${(process.env.NEXT_PUBLIC_POS_URL || "http://localhost:5173").replace(/\/+$/, "")}${
    checklist.outletCode ? `?outlet=${encodeURIComponent(checklist.outletCode)}` : ""
  }`;

  const items = [
    {
      label: "Add menu",
      done: checklist.addMenu,
      href: "/app/menu",
      external: false,
    },
    {
      label: "Add staff",
      done: checklist.addStaff,
      href: "/app/staff",
      external: false,
    },
    {
      label: "Set up printer",
      done: checklist.setupPrinter,
      href: "/app/settings/printers",
      external: false,
    },
    {
      label: "Take first bill",
      done: checklist.takeFirstBill,
      href: posUrl,
      external: true,
    },
    {
      label: "Invite your manager",
      done: checklist.inviteManager,
      href: "/app/staff",
      external: false,
    },
  ];

  const completedCount = items.filter((item) => item.done).length;

  return (
    <section
      aria-label="Getting started checklist"
      className="mb-6 rounded-xl border border-border bg-card p-5 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-foreground">
            Finish setting up your restaurant
          </h2>
          <p className="text-xs text-muted-foreground">
            {completedCount} of {items.length} steps completed. This checklist
            hides automatically once everything is done.
          </p>
        </div>
      </div>

      <ul className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
        {items.map((item) => {
          const content = (
            <span className="flex items-center gap-2 text-sm font-medium">
              {item.done ? (
                <CheckCircle2 className="size-4 shrink-0 text-emerald-600" />
              ) : (
                <Circle className="size-4 shrink-0 text-muted-foreground" />
              )}
              <span className={item.done ? "line-through text-muted-foreground" : ""}>
                {item.label}
              </span>
            </span>
          );

          return (
            <li
              key={item.label}
              className="rounded-lg border border-border/70 bg-muted/20 px-3 py-2.5 transition-colors hover:bg-muted/40"
            >
              {item.external ? (
                <a href={item.href} target="_blank" rel="noopener noreferrer">
                  {content}
                </a>
              ) : (
                <Link href={item.href}>{content}</Link>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
