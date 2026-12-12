/* eslint-disable no-console */
import { PrismaClient } from '@prisma/client';

/**
 * Post-load-test invariant verifier:
 * 1. Zero duplicate invoice numbers per outlet.
 * 2. Zero invoice sequence gaps per (outlet_id, series, financial_year).
 * 3. Top slow queries from pg_stat_statements (if extension enabled).
 */
async function main() {
  if (process.env.NODE_ENV === 'production' && process.env.LOAD_TEST_ALLOW_STAGING !== 'true') {
    throw new Error('Refusing to run against NODE_ENV=production without LOAD_TEST_ALLOW_STAGING=true.');
  }

  const prisma = new PrismaClient();
  try {
    const duplicateInvoices = await prisma.$queryRaw<
      Array<{ outlet_id: string; invoice_number: string; cnt: bigint }>
    >`
      SELECT outlet_id, invoice_number, COUNT(*) AS cnt
      FROM invoice
      GROUP BY outlet_id, invoice_number
      HAVING COUNT(*) > 1
    `;

    const invoiceGaps = await prisma.$queryRaw<
      Array<{
        outlet_id: string;
        series: string;
        financial_year: string;
        expected_max: number;
        actual_count: bigint;
      }>
    >`
      SELECT
        seq.outlet_id,
        seq.series,
        seq.financial_year,
        seq.next_no - 1 AS expected_max,
        COUNT(inv.id) AS actual_count
      FROM invoice_sequence seq
      LEFT JOIN invoice inv
        ON inv.outlet_id = seq.outlet_id
       AND inv.financial_year = seq.financial_year
       AND inv.invoice_number LIKE (seq.series || '%')
      GROUP BY seq.outlet_id, seq.series, seq.financial_year, seq.next_no
      HAVING (seq.next_no - 1) <> COUNT(inv.id)
    `;

    console.log(`Duplicate invoices found: ${duplicateInvoices.length}`);
    if (duplicateInvoices.length > 0) {
      console.error(duplicateInvoices);
    }

    console.log(`Invoice sequence gaps found: ${invoiceGaps.length}`);
    if (invoiceGaps.length > 0) {
      console.error(invoiceGaps);
    }

    try {
      const slowQueries = await prisma.$queryRaw<
        Array<{
          calls: bigint;
          mean_exec_time_ms: number;
          total_exec_time_ms: number;
          query: string;
        }>
      >`
        SELECT
          calls,
          ROUND(mean_exec_time::numeric, 2)::float8 AS mean_exec_time_ms,
          ROUND(total_exec_time::numeric, 2)::float8 AS total_exec_time_ms,
          LEFT(query, 180) AS query
        FROM pg_stat_statements
        ORDER BY mean_exec_time DESC
        LIMIT 15
      `;
      console.log('Top slow queries (pg_stat_statements):');
      console.table(slowQueries);
    } catch {
      console.log('pg_stat_statements not enabled on this Postgres instance (skipping query stats).');
    }

    if (duplicateInvoices.length > 0 || invoiceGaps.length > 0) {
      process.exitCode = 1;
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
