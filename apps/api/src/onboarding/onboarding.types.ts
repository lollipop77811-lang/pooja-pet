import type { BusinessType } from '@prisma/client';

export const ONBOARDING_STEPS = [1, 2, 3, 4, 5, 6] as const;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];

export interface OnboardingChecklistResponse {
  addMenu: boolean;
  addStaff: boolean;
  setupPrinter: boolean;
  takeFirstBill: boolean;
  inviteManager: boolean;
  allDone: boolean;
  outletCode: string | null;
}

export interface StoredOnboardingState {
  currentStep: OnboardingStep;
  completedSteps: OnboardingStep[];
  skippedSteps: OnboardingStep[];
  outletId: string | null;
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

export interface OnboardingResponse extends StoredOnboardingState {
  isComplete: boolean;
  outlet: OnboardingOutletSummary | null;
  roles: OnboardingRoleOption[];
}

function isOnboardingStep(value: unknown): value is OnboardingStep {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 6;
}

export function normalizeStepList(input: unknown): OnboardingStep[] {
  if (!Array.isArray(input)) {
    return [];
  }
  const unique = new Set<OnboardingStep>();
  for (const item of input) {
    if (isOnboardingStep(item)) {
      unique.add(item);
    }
  }
  return Array.from(unique).sort((a, b) => a - b);
}

export function normalizeOnboardingState(raw: unknown): StoredOnboardingState {
  const record =
    raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};

  const currentStep: OnboardingStep = isOnboardingStep(record.currentStep) ? record.currentStep : 1;
  const completedSteps = normalizeStepList(record.completedSteps);
  const completedSet = new Set<OnboardingStep>(completedSteps);
  const skippedSteps = normalizeStepList(record.skippedSteps).filter((s) => !completedSet.has(s));
  const outletId =
    typeof record.outletId === 'string' && record.outletId.length > 0 ? record.outletId : null;

  return {
    currentStep,
    completedSteps,
    skippedSteps,
    outletId,
  };
}

export function isOnboardingComplete(state: Pick<StoredOnboardingState, 'completedSteps' | 'skippedSteps'>): boolean {
  const handled = new Set<OnboardingStep>([...state.completedSteps, ...state.skippedSteps]);
  return ONBOARDING_STEPS.every((step) => handled.has(step));
}
