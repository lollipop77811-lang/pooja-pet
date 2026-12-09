export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

export function renderWelcomeEmail(params: {
  businessName: string;
  ownerName: string;
  trialDays: number;
}): RenderedEmail {
  const subject = `Welcome to Pooja POS, ${params.businessName}!`;
  const text = `Hi ${params.ownerName},\n\nWelcome to Pooja POS! Your ${params.trialDays}-day free trial for ${params.businessName} is now active.\n\nSign in to your dashboard to complete setup and start billing.`;
  const html = `<h1>Welcome to Pooja POS</h1><p>Hi ${params.ownerName},</p><p>Your <strong>${params.trialDays}-day free trial</strong> for <strong>${params.businessName}</strong> is now active.</p>`;
  return { subject, html, text };
}

export function renderTrialEndingEmail(params: {
  businessName: string;
  daysLeft: number;
  upgradeUrl: string;
}): RenderedEmail {
  const subject = `Your Pooja POS trial ends in ${params.daysLeft} day(s)`;
  const text = `Your free trial for ${params.businessName} ends in ${params.daysLeft} day(s). Upgrade at ${params.upgradeUrl} to avoid interruption.`;
  const html = `<p>Your free trial for <strong>${params.businessName}</strong> ends in <strong>${params.daysLeft} day(s)</strong>.</p><p><a href="${params.upgradeUrl}">Upgrade now</a></p>`;
  return { subject, html, text };
}

export function renderPaymentFailedEmail(params: {
  businessName: string;
  graceDaysLeft: number;
  updatePaymentUrl: string;
}): RenderedEmail {
  const subject = `Action required: Payment failed for ${params.businessName}`;
  const text = `Your subscription payment for ${params.businessName} failed. You have ${params.graceDaysLeft} day(s) of grace left before read-only mode. Update payment at ${params.updatePaymentUrl}.`;
  const html = `<p>Your subscription payment for <strong>${params.businessName}</strong> failed.</p><p>You have <strong>${params.graceDaysLeft} day(s)</strong> of grace left. <a href="${params.updatePaymentUrl}">Update payment</a></p>`;
  return { subject, html, text };
}

export function renderPaymentReceivedEmail(params: {
  businessName: string;
  invoiceNumber: string;
  planName: string;
  totalRupees: string;
  period: string;
}): RenderedEmail {
  const subject = `Payment received — Invoice ${params.invoiceNumber}`;
  const text = `Thank you! We received ${params.totalRupees} for ${params.businessName} (${params.planName}, period ${params.period}). Invoice ${params.invoiceNumber} is attached.`;
  const html = `<p>Thank you! We received <strong>${params.totalRupees}</strong> for <strong>${params.businessName}</strong> (${params.planName}, ${params.period}).</p><p>Invoice <strong>${params.invoiceNumber}</strong> is attached as PDF.</p>`;
  return { subject, html, text };
}

export function renderDailyLowStockEmail(params: {
  outletName: string;
  date: string;
  items: Array<{ name: string; balance: string; parLevel: string }>;
}): RenderedEmail {
  const subject = `Daily Low-Stock Summary — ${params.outletName} (${params.date})`;
  const rowsText = params.items
    .map((i) => `- ${i.name}: ${i.balance} (par ${i.parLevel})`)
    .join('\n');
  const rowsHtml = params.items
    .map((i) => `<li><strong>${i.name}</strong>: ${i.balance} (par ${i.parLevel})</li>`)
    .join('');
  const text = `Low-stock items for ${params.outletName} on ${params.date}:\n${rowsText}`;
  const html = `<h2>Low-Stock Summary — ${params.outletName} (${params.date})</h2><ul>${rowsHtml}</ul>`;
  return { subject, html, text };
}

export function renderDayCloseSummaryEmail(params: {
  outletName: string;
  businessDate: string;
  billsCount: number;
  grandTotalRupees: string;
  cashDifferenceRupees: string;
}): RenderedEmail {
  const subject = `Day Close Summary — ${params.outletName} (${params.businessDate})`;
  const text = `Day closed for ${params.outletName} (${params.businessDate}).\nBills: ${params.billsCount}\nTotal Sales: ${params.grandTotalRupees}\nCash Difference: ${params.cashDifferenceRupees}`;
  const html = `<h2>Day Close — ${params.outletName} (${params.businessDate})</h2><p>Bills: <strong>${params.billsCount}</strong></p><p>Total Sales: <strong>${params.grandTotalRupees}</strong></p><p>Cash Difference: <strong>${params.cashDifferenceRupees}</strong></p>`;
  return { subject, html, text };
}
