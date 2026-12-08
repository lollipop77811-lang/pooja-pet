export interface ReportColumn {
  key: string;
  label: string;
  type: 'string' | 'number' | 'paise' | 'bp';
}

export interface ReportOutletMeta {
  id: string;
  name: string;
  code: string;
}

export interface ReportMeta {
  title: string;
  subtitle?: string;
  disclaimer?: string;
  period: {
    fromDate: string;
    toDate: string;
  };
  outlets: ReportOutletMeta[];
  generatedAt: string;
  timezone: 'Asia/Kolkata';
}

export type ReportRow = Record<string, string | number>;

export interface ReportResult {
  meta: ReportMeta;
  columns: ReportColumn[];
  rows: ReportRow[];
  totals: ReportRow;
  sections?: Record<string, unknown>;
}

export interface ReportParams {
  outletIds?: string[];
  fromDate: string;
  toDate: string;
  groupBy?: 'day' | 'outlet' | 'orderType';
  categoryId?: string;
  orderType?: string;
}
