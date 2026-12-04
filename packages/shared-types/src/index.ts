export type FoodType = 'VEG' | 'NON_VEG' | 'EGG' | 'NONE';

export interface PosMenuCategory {
  id: string;
  name: string;
  sortOrder: number;
}

export interface PosMenuVariant {
  id: string;
  name: string;
  pricePaise: number;
}

export interface PosMenuItem {
  id: string;
  categoryId: string;
  name: string;
  description: string | null;
  foodType: FoodType;
  imageUrl: string | null;
  sortOrder: number;
  isAvailable: boolean;
  taxRateBp: number;
  variants: PosMenuVariant[];
  addonGroupIds: string[];
}

export interface PosMenuAddon {
  id: string;
  name: string;
  pricePaise: number;
  foodType: FoodType;
}

export interface PosMenuAddonGroup {
  id: string;
  name: string;
  minSelect: number;
  maxSelect: number;
  addons: PosMenuAddon[];
}

export interface PosMenuSettings {
  pricesIncludeGst: boolean;
}

export interface PosMenuResponse {
  menuVersion: number;
  generatedAt: string;
  categories: PosMenuCategory[];
  items: PosMenuItem[];
  addonGroups: PosMenuAddonGroup[];
  settings: PosMenuSettings;
}

export interface MenuVersionResponse {
  menuVersion: number;
}

export type BusinessType = 'CLOUD_KITCHEN' | 'RESTAURANT' | 'HYBRID';

export interface OutletModules {
  tables: boolean;
  kds: boolean;
  aggregators: boolean;
  dineIn: boolean;
}

export interface OutletSummary {
  id: string;
  tenantId: string;
  name: string;
  code: string;
  businessType: BusinessType;
  gstin: string | null;
  address: string | null;
  modules: OutletModules;
  settings: Record<string, unknown>;
}

export interface PinLoginRequest {
  outletCode: string;
  username: string;
  pin: string;
}

export interface PinLoginResponse {
  accessToken: string;
  user: {
    id: string;
    name: string;
    username: string;
    tenantId: string;
    role: string;
    outletId: string;
  };
}

export interface MeResponse {
  user: {
    id: string;
    tenantId: string;
    name: string;
    phone: string | null;
    email: string | null;
    username: string;
    status: string;
  };
  role: {
    id: string;
    name: string;
    isSystem: boolean;
    tenantId: string | null;
  };
  permissions: string[];
  outlets: OutletSummary[];
}

export type OrderStatus = 'OPEN' | 'HELD' | 'BILLED' | 'PAID' | 'CANCELLED';
export type OrderType = 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY';
export type AggregatorType = 'ZOMATO' | 'SWIGGY' | 'OTHER';
export type ApprovalAction = 'VOID_ITEM' | 'DISCOUNT' | 'CANCEL_BILL' | 'REFUND' | 'REPRINT';

export interface OrderItemInputPayload {
  clientId: string;
  variantId: string;
  qty: number;
  addonIds?: string[];
  notes?: string;
}

export interface CreateOrderRequest {
  clientId: string;
  outletId: string;
  orderType: OrderType;
  channelCode: string;
  tableId?: string;
  aggregator?: AggregatorType;
  aggregatorOrderRef?: string;
  customerName?: string;
  customerPhone?: string;
  guests?: number;
  notes?: string;
  items: OrderItemInputPayload[];
}

export interface AddOrderItemsRequest {
  version: number;
  items: OrderItemInputPayload[];
}

export interface UpdateOrderItemRequest {
  version: number;
  qty?: number;
  notes?: string | null;
}

export interface VoidOrderItemRequest {
  version: number;
  reason: string;
  approvalId?: string;
}

export interface UpdateOrderRequest {
  version: number;
  tableId?: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
  guests?: number | null;
  notes?: string | null;
}

export interface CreateApprovalRequest {
  outletId: string;
  action: ApprovalAction;
  orderId: string;
  username: string;
  pin: string;
  metadata?: Record<string, unknown>;
}

export interface CreateApprovalResponse {
  approvalId: string;
  expiresAt: string;
}

export interface TableStatusItem {
  id: string;
  areaId: string;
  areaName: string;
  name: string;
  seats: number;
  sortOrder: number;
  openOrderId: string | null;
  orderNumber: number | null;
  orderStatus: OrderStatus | null;
  guests: number | null;
  runningTotalPaise: number | null;
  minutesOpen: number | null;
}

export interface OrderItemSummary {
  id: string;
  clientId: string;
  menuItemId: string;
  variantId: string;
  itemName: string;
  variantName: string;
  unitPricePaise: number;
  addons: Array<{ id: string; name: string; pricePaise: number }>;
  qty: number;
  taxRateBp: number;
  notes: string | null;
  status: 'ACTIVE' | 'VOIDED';
}

export interface PosOrderSummary {
  id: string;
  outletId: string;
  clientId: string;
  orderNumber: number;
  businessDate: string;
  orderType: OrderType;
  status: OrderStatus;
  version: number;
  guests: number | null;
  customerName?: string | null;
  customerPhone?: string | null;
  serviceCharge?: {
    enabled?: boolean;
    rateBp?: number;
    taxRateBp?: number;
  };
  totals: {
    grossPaise?: number;
    discountPaise?: number;
    taxablePaise?: number;
    cgstPaise?: number;
    sgstPaise?: number;
    serviceChargePaise?: number;
    serviceChargeTaxPaise?: number;
    roundOffPaise?: number;
    grandTotalPaise?: number;
    taxSummary?: Array<{
      rateBp: number;
      taxablePaise: number;
      cgstPaise: number;
      sgstPaise: number;
      taxPaise: number;
    }>;
  };
  items: OrderItemSummary[];
  payments?: PaymentSummary[];
  invoice?: InvoiceSummary | null;
  table: { id: string; name: string; areaId: string } | null;
  channel: { id: string; code: string; name: string };
}

export type PaymentMethod = 'CASH' | 'UPI' | 'CARD' | 'OTHER';

export interface PaymentSummary {
  id: string;
  clientId: string;
  method: PaymentMethod;
  amountPaise: number;
  tenderedPaise: number | null;
  changePaise: number | null;
  reference: string | null;
  status: 'COMPLETED' | 'REFUNDED';
}

export interface InvoiceSummary {
  id: string;
  outletId: string;
  orderId: string;
  documentType: 'TAX_INVOICE' | 'BILL_OF_SUPPLY';
  invoiceNumber: string;
  status: 'ISSUED' | 'CANCELLED';
  issuedAt: string;
}

export interface BillDiscountInput {
  type: 'PERCENT' | 'AMOUNT';
  value: number;
}

export interface ApplyDiscountRequest {
  version: number;
  orderDiscount?: BillDiscountInput | null;
  lineDiscounts?: Array<{ itemId: string; discount?: BillDiscountInput | null }>;
  reason: string;
  approvalId?: string;
}

export interface UpdateServiceChargeRequest {
  version: number;
  enabled: boolean;
}

export interface CreatePaymentRequest {
  clientId: string;
  method: PaymentMethod;
  amountPaise: number;
  tenderedPaise?: number;
  reference?: string;
}

export interface SettleOrderRequest {
  version: number;
  payments: CreatePaymentRequest[];
}

export interface PrintInvoiceRequest {
  printerId?: string;
  reprint?: boolean;
}

export type PrintInvoiceResponse =
  | { mode: 'BROWSER'; html: string }
  | { mode: 'LAN' | 'AGENT_USB'; jobId: string; status: string };
