export type TenantStatus = "TRIAL" | "ACTIVE" | "SUSPENDED";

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
  maxOutlets: number;
  maxUsers: number;
  modules: unknown;
  priceMonthlyPaise: number;
  createdAt: string;
  updatedAt: string;
}

export interface AdminLoginResponse {
  accessToken: string;
  admin: {
    id: string;
    email: string;
  };
}
