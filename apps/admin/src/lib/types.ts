export type TenantStatus =
  | "TRIAL"
  | "TRIALING"
  | "ACTIVE"
  | "PAST_DUE"
  | "SUSPENDED"
  | "CANCELLED";

export interface AdminTenantItem {
  id: string;
  name: string;
  status: TenantStatus;
  plan: {
    code: string;
    name: string;
  } | null;
  outletCount: number;
  ownerPhone: string | null;
  createdAt: string;
}

export interface PaginatedAdminTenantsResponse {
  items: AdminTenantItem[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface AdminPlanItem {
  id: string;
  code: string;
  name: string;
  pricePerOutletPaise?: number;
  billingPeriod?: "MONTHLY" | "YEARLY";
  maxOutlets: number;
  maxUsersPerOutlet?: number;
  maxUsers: number;
  modules: unknown;
  isPublic?: boolean;
  razorpayPlanId?: string | null;
  sortOrder?: number;
  priceMonthlyPaise: number;
  createdAt: string;
  updatedAt: string;
}

export interface AdminLoginResponse {
  requiresTotp?: boolean;
  challengeToken?: string;
  accessToken?: string;
  admin: {
    id: string;
    email: string;
    role?: "SUPPORT" | "ADMIN";
    totpEnabled?: boolean;
  };
}
