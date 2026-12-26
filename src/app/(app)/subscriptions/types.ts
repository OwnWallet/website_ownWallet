import type {
  SubscriptionCurrency,
  SubscriptionCycle,
  SubscriptionGroup,
  SubscriptionStatus,
} from "@/lib/subscriptions";

export interface SubscriptionRow {
  id: string;
  name: string;
  provider: string | null;
  serviceGroup: SubscriptionGroup;
  amount: number;
  currency: SubscriptionCurrency;
  exchangeRate: number | null;
  billingCycle: SubscriptionCycle;
  billingDay: number | null;
  nextBillingDate: string;
  remindDaysBefore: number;
  autoRenew: boolean;
  status: SubscriptionStatus;
  cancelUrl: string | null;
  note: string | null;
  lastPaidAt: string | null;
  walletId: string | null;
  walletName: string | null;
  categoryId: string | null;
  categoryName: string | null;
  autoPost: boolean;
  prices: { amount: number; currency: string; changedAt: string }[];
  members: { person: string; shareAmount: number }[];
}

export interface WalletOption {
  id: string;
  name: string;
  type: string;
  bankName: string | null;
  isDefault: boolean;
}

export interface CategoryOption {
  id: string;
  name: string;
  icon: string | null;
}
