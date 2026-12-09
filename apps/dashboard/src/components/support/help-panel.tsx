"use client";

import { useState } from "react";
import { usePathname } from "next/navigation";
import { ExternalLink, HelpCircle, MessageCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { OutletSummary } from "@/lib/types";

interface SupportTicketRow {
  id: string;
  subject: string;
  category: string;
  status: string;
  createdAt: string;
}

export function HelpPanel({ outlets }: { outlets: OutletSummary[] }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [tickets, setTickets] = useState<SupportTicketRow[]>([]);
  const [subject, setSubject] = useState("");
  const [category, setCategory] = useState("OTHER");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const helpCentreUrl =
    process.env.NEXT_PUBLIC_HELP_CENTRE_URL || "https://help.poojapos.in";
  const supportWhatsapp =
    process.env.NEXT_PUBLIC_SUPPORT_WHATSAPP || "919999999999";
  const outletCode = outlets[0]?.code ?? "NONE";
  const whatsappUrl = `https://wa.me/${supportWhatsapp}?text=${encodeURIComponent(
    `Hi Pooja POS Support, I need help (Outlet code: ${outletCode}, Page: ${pathname}).`
  )}`;

  async function loadTickets() {
    const res = await fetch("/api/support/tickets", { cache: "no-store" });
    if (res.ok) {
      const data = (await res.json()) as SupportTicketRow[];
      setTickets(Array.isArray(data) ? data : []);
    }
  }

  function handleOpen() {
    setOpen(true);
    setNotice(null);
    setError(null);
    void loadTickets();
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/support/tickets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          subject: subject.trim(),
          category,
          message: message.trim(),
          outletId: outlets[0]?.id,
          app: "dashboard",
          appVersion: "1.0.0",
          currentPage: pathname,
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { message?: string };
        setError(err.message ?? "Failed to submit ticket");
        return;
      }
      setSubject("");
      setMessage("");
      setNotice("Support ticket submitted.");
      await loadTickets();
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={handleOpen}
        aria-label="Open Help"
      >
        <HelpCircle className="mr-1.5 size-4" />
        Help
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Help &amp; Support</DialogTitle>
          </DialogHeader>

          <div className="flex flex-wrap gap-2">
            <a
              href={helpCentreUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={buttonVariants({ size: "sm", variant: "outline" })}
            >
              <ExternalLink className="mr-1.5 size-3.5" />
              Help Centre
            </a>
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={buttonVariants({ size: "sm", variant: "default" })}
            >
              <MessageCircle className="mr-1.5 size-3.5" />
              WhatsApp Support
            </a>
          </div>

          {error && (
            <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {error}
            </div>
          )}
          {notice && (
            <div className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700">
              {notice}
            </div>
          )}

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="sup-cat">Category</Label>
              <select
                id="sup-cat"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              >
                <option value="BILLING">BILLING</option>
                <option value="PRINTING">PRINTING</option>
                <option value="MENU">MENU</option>
                <option value="ACCOUNT">ACCOUNT</option>
                <option value="OTHER">OTHER</option>
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="sup-sub">Subject</Label>
              <Input
                id="sup-sub"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Brief summary"
                required
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="sup-msg">Message</Label>
              <textarea
                id="sup-msg"
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Describe the issue..."
                rows={3}
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                required
              />
            </div>
            <Button type="submit" disabled={busy} className="w-full">
              {busy ? "Submitting..." : "Submit Ticket"}
            </Button>
          </form>

          <div className="space-y-2 border-t pt-3">
            <p className="text-xs font-semibold text-muted-foreground uppercase">
              Recent Tickets
            </p>
            {tickets.length === 0 ? (
              <p className="text-xs text-muted-foreground">No recent tickets.</p>
            ) : (
              <ul className="space-y-1.5">
                {tickets.map((t) => (
                  <li
                    key={t.id}
                    className="flex items-center justify-between rounded-md border px-3 py-2 text-xs"
                  >
                    <span className="truncate font-medium">{t.subject}</span>
                    <Badge variant="secondary">{t.status}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
