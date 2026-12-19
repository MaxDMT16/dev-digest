export type Plan = 'free' | 'pro';

export interface Subscription {
  plan: Plan;
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
  canceledAt: string | null;
}

export type SubscriptionStatus =
  | { state: 'free' }
  | { state: 'trialing'; daysLeft: number }
  | { state: 'active'; renewsInDays: number }
  | { state: 'grace'; daysOverdue: number }
  | { state: 'expired' };

const DAY_MS = 24 * 60 * 60 * 1000;
const GRACE_DAYS = 3;

export function getSubscriptionStatus(sub: Subscription): SubscriptionStatus {
  const now = Date.now();

  if (sub.plan === 'free') return { state: 'free' };

  if (sub.trialEndsAt) {
    const left = new Date(sub.trialEndsAt).getTime() - now;
    if (left > 0) return { state: 'trialing', daysLeft: Math.ceil(left / DAY_MS) };
  }

  if (!sub.currentPeriodEnd) return { state: 'expired' };

  const end = new Date(sub.currentPeriodEnd).getTime();
  if (end > now) {
    if (sub.canceledAt) return { state: 'expired' };
    return { state: 'active', renewsInDays: Math.ceil((end - now) / DAY_MS) };
  }

  const overdue = Math.floor((now - end) / DAY_MS);
  if (overdue < GRACE_DAYS && !sub.canceledAt) return { state: 'grace', daysOverdue: overdue };
  return { state: 'expired' };
}
