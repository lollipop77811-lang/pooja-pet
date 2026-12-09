import type { Metadata } from "next";
import { Mail, MapPin, MessageCircle, Phone } from "lucide-react";
import { SITE_CONFIG } from "@/lib/site-config";

export const metadata: Metadata = {
  title: "Contact Us",
  description: `Reach ${SITE_CONFIG.brandName} by email, phone, or WhatsApp for sales and support.`,
};

export default function ContactPage() {
  const whatsappUrl = `https://wa.me/${SITE_CONFIG.supportWhatsapp.replace(/[^0-9]/g, "")}?text=${encodeURIComponent(
    `Hi ${SITE_CONFIG.brandName}, I would like to know more about your restaurant software.`
  )}`;

  return (
    <div className="mx-auto max-w-4xl px-4 py-14 sm:px-6 sm:py-20">
      <h1 className="text-3xl font-extrabold tracking-tight text-slate-900 sm:text-4xl">
        Contact us
      </h1>
      <p className="mt-3 text-base text-slate-600">
        Have a question about pricing, hardware, or onboarding your outlets?
        Reach out directly.
      </p>

      <div className="mt-10 grid gap-6 sm:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-white p-6">
          <Mail className="size-5 text-slate-900" />
          <h2 className="mt-3 text-base font-semibold text-slate-900">Email</h2>
          <p className="mt-1 text-sm text-slate-600">
            Support:{" "}
            <a
              href={`mailto:${SITE_CONFIG.supportEmail}`}
              className="font-medium text-slate-900 underline"
            >
              {SITE_CONFIG.supportEmail}
            </a>
          </p>
          <p className="mt-1 text-sm text-slate-600">
            Sales:{" "}
            <a
              href={`mailto:${SITE_CONFIG.salesEmail}`}
              className="font-medium text-slate-900 underline"
            >
              {SITE_CONFIG.salesEmail}
            </a>
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-6">
          <Phone className="size-5 text-slate-900" />
          <h2 className="mt-3 text-base font-semibold text-slate-900">Phone</h2>
          <p className="mt-1 text-sm text-slate-600">
            Monday to Saturday, 9:30 AM – 7:30 PM IST
          </p>
          <p className="mt-2 text-sm font-semibold text-slate-900">
            {SITE_CONFIG.supportPhone}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-6">
          <MessageCircle className="size-5 text-emerald-600" />
          <h2 className="mt-3 text-base font-semibold text-slate-900">
            WhatsApp
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Chat with our onboarding team on WhatsApp.
          </p>
          <a
            href={whatsappUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-3 inline-block rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700"
          >
            Message on WhatsApp
          </a>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-6">
          <MapPin className="size-5 text-slate-900" />
          <h2 className="mt-3 text-base font-semibold text-slate-900">
            Office address
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-slate-600">
            {SITE_CONFIG.legalEntityName}
            <br />
            {SITE_CONFIG.officeAddress}
          </p>
        </div>
      </div>
    </div>
  );
}
