import type { MerchantStatus } from '../state/AuthStore';

export const STATUS_LABEL: Record<MerchantStatus, string> = {
  PENDING_VERIFICATION: 'Waiting for review',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  SUSPENDED: 'Suspended'
};

export const statusTone = (s: MerchantStatus) =>
s === 'APPROVED' ? 'green' : s === 'PENDING_VERIFICATION' ? 'amber' : 'red';
