export const SUPPORT_PROVIDER = Symbol('SUPPORT_PROVIDER');

export interface SupportTicketDispatchPayload {
  ticketId: string;
  tenantId: string;
  tenantName: string;
  userId: string;
  userName: string;
  userEmail: string | null;
  role: string;
  outletId: string | null;
  outletName: string | null;
  outletCode: string | null;
  app: string | null;
  appVersion: string | null;
  currentPage: string | null;
  category: string;
  subject: string;
  message: string;
  screenshot: string | null;
}

export interface SupportProvider {
  createTicket(
    payload: SupportTicketDispatchPayload,
  ): Promise<{ externalId: string }>;
}
