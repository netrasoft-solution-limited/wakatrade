import type { Tone } from '../components/merchant/OrderBadges';

export type SupportTopic = 'ORDERS' | 'PAYMENTS' | 'PRODUCTS' | 'ACCOUNT' | 'TECHNICAL' | 'OTHER';
export type CaseStatus = 'OPEN' | 'ANSWERED' | 'RESOLVED';

export const SUPPORT_TOPICS: {id: SupportTopic;label: string;}[] = [
{ id: 'ORDERS', label: 'Orders and delivery' },
{ id: 'PAYMENTS', label: 'Payments and payouts' },
{ id: 'PRODUCTS', label: 'Products and listings' },
{ id: 'ACCOUNT', label: 'Account, team and verification' },
{ id: 'TECHNICAL', label: 'Something isn’t working' },
{ id: 'OTHER', label: 'Something else' }];


/** Status wording for each side: the store waits on us when OPEN; support waits on the store when ANSWERED. */
export const CASE_STATUS: Record<CaseStatus, {store: string;staff: string;tone: Tone;}> = {
  OPEN: { store: 'Waiting for WakaTrade', staff: 'Needs reply', tone: 'amber' },
  ANSWERED: { store: 'WakaTrade replied', staff: 'Waiting for their reply', tone: 'green' },
  RESOLVED: { store: 'Solved', staff: 'Resolved', tone: 'neutral' }
};

export type CaseSummary = {
  ref: string;
  topic: SupportTopic;
  topicLabel: string;
  subject: string;
  status: CaseStatus;
  orderRef: string | null;
  messages: number;
  createdAt: string;
  lastMessageAt: string;
};

export type CaseDetail = {
  ref: string;
  topic: SupportTopic;
  topicLabel: string;
  subject: string;
  status: CaseStatus;
  createdAt: string;
  resolvedAt: string | null;
  resolutionNote: string | null;
  openedBy: string;
  order: {ref: string;fulfilmentStatus: string;deliveryStatus: string | null;paymentStatus: string;placedAt: string;} | null;
  store?: {slug: string;name: string;status: string;} | null;
  customer?: {id: string;name: string;email: string | null;} | null;
  messages: {id: string;fromStaff: boolean;author: string;body: string;at: string;}[];
};
