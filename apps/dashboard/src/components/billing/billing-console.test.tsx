import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OutletRecord } from "@/lib/types";
import { BillingConsole } from "./billing-console";

const OUTLETS: OutletRecord[] = [
  {
    id: "outlet-1",
    tenantId: "tenant-1",
    name: "Indiranagar",
    code: "IND001",
    businessType: "RESTAURANT",
    modules: {},
    settings: {},
    gstin: null,
    address: "100 Feet Road",
    archivedAt: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
];

describe("BillingConsole", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("renders Today summary card, invoice list, and filtered totals row", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/invoices/summary")) {
        return new Response(
          JSON.stringify({
            bills: 1,
            cancelledBills: 0,
            grossPaise: 20000,
            discountPaise: 0,
            taxPaise: 1000,
            netPaise: 21000,
            creditNotesPaise: 0,
            byPaymentMethod: { CASH: 21000, UPI: 0, CARD: 0, OTHER: 0 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.startsWith("/api/invoices?")) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: "inv-1",
                outletId: "outlet-1",
                orderId: "ord-1",
                invoiceNumber: "IND/26-27/000001",
                documentType: "TAX_INVOICE",
                status: "ISSUED",
                issuedAt: "2026-12-03T05:30:00.000Z",
                totals: {
                  grossPaise: 20000,
                  discountPaise: 0,
                  cgstPaise: 500,
                  sgstPaise: 500,
                  serviceChargeTaxPaise: 0,
                  grandTotalPaise: 21000,
                },
                creditNotes: [],
                order: {
                  id: "ord-1",
                  orderNumber: 1,
                  orderType: "TAKEAWAY",
                  customerName: null,
                  payments: [
                    {
                      id: "pay-1",
                      method: "CASH",
                      amountPaise: 21000,
                      status: "COMPLETED",
                    },
                  ],
                },
              },
            ],
            total: 1,
            page: 1,
            limit: 20,
            summary: {
              bills: 1,
              cancelledBills: 0,
              grossPaise: 20000,
              discountPaise: 0,
              taxPaise: 1000,
              netPaise: 21000,
              creditNotesPaise: 0,
              byPaymentMethod: { CASH: 21000, UPI: 0, CARD: 0, OTHER: 0 },
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response("{}", { status: 404 });
    });

    vi.stubGlobal("fetch", fetchMock);

    render(
      <BillingConsole
        initialOutlets={OUTLETS}
        permissions={["report.view", "payment.collect", "bill.void"]}
      />
    );

    await waitFor(() => {
      expect(screen.getByText("IND/26-27/000001")).toBeInTheDocument();
    });

    expect(screen.getByTestId("today-bills-count")).toHaveTextContent("1");
    expect(screen.getByTestId("today-net-sales")).toHaveTextContent("210.00");
    expect(screen.getByText(/Filtered totals \(1 active bills\)/i)).toBeInTheDocument();
  });
});
