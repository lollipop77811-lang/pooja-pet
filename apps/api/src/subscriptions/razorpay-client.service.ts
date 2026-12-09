import { Injectable } from '@nestjs/common';
import { createHmac, randomUUID, timingSafeEqual } from 'crypto';
import Razorpay from 'razorpay';

export interface RazorpayPlanEntity {
  id: string;
}

export interface RazorpayCustomerEntity {
  id: string;
}

export interface RazorpaySubscriptionEntity {
  id: string;
  plan_id: string;
  status: string;
  quantity?: number;
  current_start?: number | null;
  current_end?: number | null;
  ended_at?: number | null;
  notes?: Record<string, string>;
}

@Injectable()
export class RazorpayClientService {
  private client: Razorpay | null = null;
  private mockSubs = new Map<string, RazorpaySubscriptionEntity>();
  private mockSeq = 1;

  private isMockMode(): boolean {
    return process.env.RAZORPAY_KEY_ID === 'rzp_test_mock';
  }

  getKeyId(): string {
    return process.env.RAZORPAY_KEY_ID || '';
  }

  getWebhookSecret(): string {
    return process.env.RAZORPAY_WEBHOOK_SECRET || '';
  }

  private getClient(): Razorpay {
    if (!this.client) {
      const keyId = process.env.RAZORPAY_KEY_ID || '';
      const keySecret = process.env.RAZORPAY_KEY_SECRET || '';
      if (!keyId || !keySecret) {
        throw new Error('RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET must be set');
      }
      this.client = new Razorpay({ key_id: keyId, key_secret: keySecret });
    }
    return this.client;
  }

  async createPlan(params: {
    period: 'monthly' | 'yearly';
    interval: number;
    item: { name: string; amount: number; currency: 'INR'; description?: string };
  }): Promise<RazorpayPlanEntity> {
    if (this.isMockMode()) {
      return { id: `plan_mock_${randomUUID().slice(0, 8)}` };
    }
    const res = await this.getClient().plans.create(params);
    return res as unknown as RazorpayPlanEntity;
  }

  async createCustomer(params: {
    name: string;
    email?: string;
    contact?: string;
    notes?: Record<string, string>;
  }): Promise<RazorpayCustomerEntity> {
    if (this.isMockMode()) {
      return { id: `cust_mock_${randomUUID().slice(0, 8)}` };
    }
    const res = await this.getClient().customers.create({
      name: params.name,
      ...(params.email ? { email: params.email } : {}),
      ...(params.contact ? { contact: params.contact } : {}),
      notes: params.notes,
    });
    return res as unknown as RazorpayCustomerEntity;
  }

  async createSubscription(params: {
    planId: string;
    quantity: number;
    totalCount: number;
    customerNotify: 0 | 1;
    notes?: Record<string, string>;
  }): Promise<RazorpaySubscriptionEntity> {
    if (this.isMockMode()) {
      const sub: RazorpaySubscriptionEntity = {
        id: `sub_mock_${randomUUID().slice(0, 8)}`,
        plan_id: params.planId,
        status: 'active',
        quantity: params.quantity,
        current_start: Math.floor(Date.now() / 1000),
        current_end: Math.floor(Date.now() / 1000) + 30 * 86_400,
        notes: params.notes,
      };
      this.mockSubs.set(sub.id, sub);
      return sub;
    }
    const res = await this.getClient().subscriptions.create({
      plan_id: params.planId,
      quantity: params.quantity,
      total_count: params.totalCount,
      customer_notify: params.customerNotify,
      notes: params.notes,
    });
    return res as unknown as RazorpaySubscriptionEntity;
  }

  async fetchSubscription(
    subscriptionId: string,
  ): Promise<RazorpaySubscriptionEntity> {
    if (this.isMockMode()) {
      const existing = this.mockSubs.get(subscriptionId);
      if (existing) return existing;
      return {
        id: subscriptionId,
        plan_id: '',
        status: 'active',
        current_start: Math.floor(Date.now() / 1000),
        current_end: Math.floor(Date.now() / 1000) + 30 * 86_400,
      };
    }
    const res = await this.getClient().subscriptions.fetch(subscriptionId);
    return res as unknown as RazorpaySubscriptionEntity;
  }

  async updateSubscription(
    subscriptionId: string,
    params: {
      plan_id?: string;
      quantity?: number;
      schedule_change_at?: 'now' | 'cycle_end';
    },
  ): Promise<RazorpaySubscriptionEntity> {
    if (this.isMockMode()) {
      const existing = this.mockSubs.get(subscriptionId);
      const updated: RazorpaySubscriptionEntity = {
        id: subscriptionId,
        plan_id: params.plan_id ?? existing?.plan_id ?? '',
        status: existing?.status ?? 'active',
        quantity: params.quantity ?? existing?.quantity ?? 1,
        current_start: existing?.current_start ?? Math.floor(Date.now() / 1000),
        current_end: existing?.current_end ?? Math.floor(Date.now() / 1000) + 30 * 86_400,
      };
      this.mockSubs.set(subscriptionId, updated);
      return updated;
    }
    const res = await this.getClient().subscriptions.update(
      subscriptionId,
      params,
    );
    return res as unknown as RazorpaySubscriptionEntity;
  }

  async cancelSubscription(
    subscriptionId: string,
    cancelAtCycleEnd: boolean,
  ): Promise<RazorpaySubscriptionEntity> {
    if (this.isMockMode()) {
      const existing = this.mockSubs.get(subscriptionId);
      const updated: RazorpaySubscriptionEntity = {
        id: subscriptionId,
        plan_id: existing?.plan_id ?? '',
        status: cancelAtCycleEnd ? existing?.status ?? 'active' : 'cancelled',
        quantity: existing?.quantity ?? 1,
        current_start: existing?.current_start ?? Math.floor(Date.now() / 1000),
        current_end: existing?.current_end ?? Math.floor(Date.now() / 1000) + 30 * 86_400,
      };
      this.mockSubs.set(subscriptionId, updated);
      return updated;
    }
    const res = await this.getClient().subscriptions.cancel(
      subscriptionId,
      cancelAtCycleEnd,
    );
    return res as unknown as RazorpaySubscriptionEntity;
  }

  verifyWebhookSignature(
    rawBody: string,
    signature: string,
    secret: string,
  ): boolean {
    if (!rawBody || !signature || !secret) return false;
    const expected = createHmac('sha256', secret)
      .update(rawBody, 'utf8')
      .digest('hex');
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(signature, 'utf8');
    if (a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  }
}
