export type BusinessType = "CLOUD_KITCHEN" | "RESTAURANT" | "HYBRID";

export type OnboardingStep = 1 | 2 | 3 | 4;

export interface OnboardingStatusSummary {
  currentStep: OnboardingStep;
  completedSteps: OnboardingStep[];
  skippedSteps: OnboardingStep[];
  isComplete: boolean;
}

export interface OnboardingRoleOption {
  id: string;
  name: string;
}

export interface OnboardingOutletSummary {
  id: string;
  name: string;
  code: string;
  businessType: BusinessType;
  gstin: string | null;
  address: string | null;
  settings: Record<string, unknown>;
}

export interface OnboardingResponse extends OnboardingStatusSummary {
  outletId: string | null;
  outlet: OnboardingOutletSummary | null;
  roles: OnboardingRoleOption[];
}

export interface AuthUser {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  tenantId: string;
  role: string;
}

export interface AuthTokenPair {
  accessToken: string;
  refreshToken: string;
  user: AuthUser;
}

export interface OutletSummary {
  id: string;
  name: string;
  code: string;
  businessType: string;
  archivedAt: string | null;
}

export interface OutletRecord {
  id: string;
  tenantId: string;
  name: string;
  code: string;
  businessType: BusinessType;
  modules: Record<string, boolean>;
  settings: Record<string, unknown>;
  gstin: string | null;
  address: string | null;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type StaffStatus = "ACTIVE" | "DISABLED";

export interface StaffRoleOption {
  id: string;
  name: string;
  isSystem: boolean;
}

export interface StaffMemberRecord {
  id: string;
  tenantId: string;
  name: string;
  phone: string | null;
  email: string | null;
  username: string;
  roleId: string;
  status: StaffStatus;
  lastLoginAt: string | null;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  role: StaffRoleOption;
  outletIds: string[];
}

export interface MePlanSummary {
  id: string;
  code: string;
  name: string;
  maxOutlets: number;
  maxUsers: number;
}

export interface MeResponse {
  user: {
    id: string;
    tenantId: string;
    name: string;
    phone: string | null;
    email: string | null;
    username: string | null;
    status: string;
    lastLoginAt: string | null;
    createdAt: string;
    updatedAt: string;
  };
  role: {
    id: string;
    name: string;
    isSystem: boolean;
    tenantId: string | null;
  };
  permissions: string[];
  outlets: OutletSummary[];
  plan?: MePlanSummary | null;
  onboarding: OnboardingStatusSummary;
}
