"use client";

import { useState, type FormEvent } from "react";
import { trackEvent } from "@/lib/analytics";
import { captureUtmParams } from "@/lib/utm";

type BusinessTypeOption = "CLOUD_KITCHEN" | "RESTAURANT" | "HYBRID";

export function DemoForm() {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [businessName, setBusinessName] = useState("");
  const [city, setCity] = useState("");
  const [businessType, setBusinessType] =
    useState<BusinessTypeOption>("RESTAURANT");
  const [outlets, setOutlets] = useState("1");
  const [preferredTime, setPreferredTime] = useState("");
  const [website, setWebsite] = useState(""); // Honeypot

  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) {
      return;
    }

    setSubmitting(true);
    setError(null);

    try {
      const utm = captureUtmParams();
      const response = await fetch("/api/leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          phone: phone.trim(),
          businessName: businessName.trim(),
          city: city.trim(),
          businessType,
          outlets: Number(outlets) || 1,
          preferredTime: preferredTime.trim() || undefined,
          website: website || undefined,
          utmSource: utm.utm_source,
          utmMedium: utm.utm_medium,
          utmCampaign: utm.utm_campaign,
          utmTerm: utm.utm_term,
          utmContent: utm.utm_content,
        }),
      });

      if (!response.ok) {
        const data = (await response.json().catch(() => ({}))) as {
          message?: string | string[];
        };
        const msg = Array.isArray(data.message)
          ? data.message[0]
          : data.message;
        setError(msg || "Could not submit your request. Please check details.");
        return;
      }

      trackEvent("book demo", { businessType, outlets: Number(outlets) || 1 });
      setSubmitted(true);
    } catch {
      setError("Network error. Please check your connection and try again.");
    } finally {
      setSubmitting(false);
    }
  }

  if (submitted) {
    return (
      <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-6 text-emerald-900">
        <h2 className="text-lg font-bold">Demo request received</h2>
        <p className="mt-2 text-sm leading-relaxed">
          Thank you, {name}. Our team will call you on {phone} at your
          preferred time to walk you through the software.
        </p>
      </div>
    );
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8"
    >
      {/* Hidden honeypot field for spam bots */}
      <div className="hidden" aria-hidden="true">
        <label htmlFor="website">Website</label>
        <input
          id="website"
          name="website"
          type="text"
          tabIndex={-1}
          autoComplete="off"
          value={website}
          onChange={(e) => setWebsite(e.target.value)}
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label
            htmlFor="lead-name"
            className="block text-sm font-medium text-slate-800"
          >
            Your name *
          </label>
          <input
            id="lead-name"
            type="text"
            required
            placeholder="Rohan Verma"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
          />
        </div>

        <div>
          <label
            htmlFor="lead-phone"
            className="block text-sm font-medium text-slate-800"
          >
            Phone number (with country code) *
          </label>
          <input
            id="lead-phone"
            type="tel"
            required
            placeholder="+919876543210"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
          />
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label
            htmlFor="lead-business"
            className="block text-sm font-medium text-slate-800"
          >
            Restaurant / brand name *
          </label>
          <input
            id="lead-business"
            type="text"
            required
            placeholder="Spice Route Kitchen"
            value={businessName}
            onChange={(e) => setBusinessName(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
          />
        </div>

        <div>
          <label
            htmlFor="lead-city"
            className="block text-sm font-medium text-slate-800"
          >
            City *
          </label>
          <input
            id="lead-city"
            type="text"
            required
            placeholder="Bengaluru"
            value={city}
            onChange={(e) => setCity(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
          />
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label
            htmlFor="lead-type"
            className="block text-sm font-medium text-slate-800"
          >
            Business type *
          </label>
          <select
            id="lead-type"
            value={businessType}
            onChange={(e) =>
              setBusinessType(e.target.value as BusinessTypeOption)
            }
            className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
          >
            <option value="RESTAURANT">Restaurant / Cafe</option>
            <option value="CLOUD_KITCHEN">Cloud Kitchen</option>
            <option value="HYBRID">Hybrid (Dine-in + Delivery)</option>
          </select>
        </div>

        <div>
          <label
            htmlFor="lead-outlets"
            className="block text-sm font-medium text-slate-800"
          >
            Number of outlets *
          </label>
          <input
            id="lead-outlets"
            type="number"
            min={1}
            max={500}
            required
            value={outlets}
            onChange={(e) => setOutlets(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
          />
        </div>
      </div>

      <div>
        <label
          htmlFor="lead-time"
          className="block text-sm font-medium text-slate-800"
        >
          Preferred time for a 15-minute call
        </label>
        <input
          id="lead-time"
          type="text"
          placeholder="e.g. Tomorrow between 3 PM and 5 PM"
          value={preferredTime}
          onChange={(e) => setPreferredTime(e.target.value)}
          className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
        />
      </div>

      {error ? (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
        >
          {error}
        </div>
      ) : null}

      <button
        type="submit"
        disabled={submitting}
        className="w-full rounded-xl bg-slate-900 px-5 py-3 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
      >
        {submitting ? "Sending request..." : "Book a demo"}
      </button>
    </form>
  );
}
