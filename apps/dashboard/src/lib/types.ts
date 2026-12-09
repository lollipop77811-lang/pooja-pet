export type BusinessType = "CLOUD_KITCHEN" | "RESTAURANT" | "HYBRID";

export type OnboardingStep = 1 | 2 | 3 | 4 | 5 | 6;

export interface OnboardingChecklistResponse {
  addMenu: boolean;
  addStaff: boolean;
  setupPrinter: boolean;
  takeFirstBill: boolean;
  inviteManager: boolean;
  allDone: boolean;
  outletCode: string | null;
}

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

export interface MeSubscriptionSummary {
  status: string;
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
  graceEndsAt: string | null;
  outletsPurchased: number | null;
  cancelAtPeriodEnd: boolean;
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
  subscription?: MeSubscriptionSummary;
  impersonation?: {
    adminName: string;
    mode: "READ_ONLY" | "FULL";
    reason: string;
    expiresAt: string | null;
  } | null;
  onboarding: OnboardingStatusSummary;
}

export interface MenuCategoryRecord {
  id: string;
  tenantId: string;
  name: string;
  sortOrder: number;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TaxRuleRecord {
  id: string;
  tenantId: string;
  name: string;
  rateBp: number;
  hsnCode: string | null;
  isDefault: boolean;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SalesChannelRecord {
  id: string;
  tenantId: string;
  code: string;
  name: string;
  sortOrder: number;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type FoodType = "VEG" | "NON_VEG" | "EGG" | "NONE";

export interface ChannelPriceRecord {
  id: string;
  tenantId: string;
  variantId: string;
  channelId: string;
  pricePaise: number;
}

export interface VariantRecord {
  id: string;
  tenantId: string;
  itemId: string;
  name: string;
  pricePaise: number;
  sortOrder: number;
  archivedAt: string | null;
  channelPrices: ChannelPriceRecord[];
}

export interface PriceTableEntry {
  variantId: string;
  variantName: string;
  channelId: string;
  channelCode: string;
  channelName: string;
  pricePaise: number;
  isChannelOverride: boolean;
  inclusive: boolean;
  basePaise: number;
  taxPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  totalPaise: number;
}

export interface MenuItemRecord {
  id: string;
  tenantId: string;
  categoryId: string;
  name: string;
  description: string | null;
  foodType: FoodType;
  taxRuleId: string;
  imageKey: string | null;
  imageUrl: string | null;
  sortOrder: number;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  category: MenuCategoryRecord;
  taxRule: TaxRuleRecord;
  variants: VariantRecord[];
  addonGroupIds: string[];
  priceTable: PriceTableEntry[];
}

export interface PaginatedItemsResponse {
  items: MenuItemRecord[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface OutletAvailabilityResponse {
  outletId: string;
  unavailableItemIds: string[];
}

export interface SignedUploadResponse {
  uploadUrl: string;
  key: string;
}

export interface AddonRecord {
  id: string;
  tenantId: string;
  groupId: string;
  name: string;
  pricePaise: number;
  foodType: FoodType;
  sortOrder: number;
  archivedAt: string | null;
}

export interface AddonGroupRecord {
  id: string;
  tenantId: string;
  name: string;
  minSelect: number;
  maxSelect: number;
  archivedAt: string | null;
  addons: AddonRecord[];
}

export type ImportRowStatus = "OK" | "WARNING" | "ERROR";

export interface ImportRowValidation {
  rowNumber: number;
  status: ImportRowStatus;
  messages: string[];
}

export interface ImportSummary {
  categoriesToCreate: number;
  itemsToCreate: number;
  itemsToUpdate: number;
  variantsToCreate: number;
  errors: number;
  warnings: number;
}

export interface PreviewImportResponse {
  jobId: string;
  summary: ImportSummary;
  rows: ImportRowValidation[];
}

export interface ConfirmImportResponse {
  jobId: string;
  status: "PREVIEWED" | "CONFIRMED" | "FAILED";
  summary: ImportSummary;
  skippedErrorRows: ImportRowValidation[];
}
