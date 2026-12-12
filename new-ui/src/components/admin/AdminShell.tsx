import { useAuth } from '../../state/AuthStore';
import type { ReactNode } from 'react';
import { PortalHeader, type Crumb } from '../portal/PortalHeader';
import { PortalSidebar } from '../portal/PortalSidebar';
import { useApi } from '../../hooks/useApi';

export function AdminShell({ crumbs, children, wide }: {crumbs: Crumb[];children: ReactNode;wide?: boolean;}) {
  // Support agents can't see the admin-only queues, so don't ask for their counts.
  const isAdmin = !!useAuth().user?.roles.includes('ADMIN');
  const queue = useApi<{counts: {new: number;edit: number;};}>(isAdmin ? '/admin/moderation' : null);
  const waiting = queue.data ? queue.data.counts.new + queue.data.counts.edit : 0;
  const merchants = useApi<{counts: Record<string, number>;}>(isAdmin ? '/admin/merchants?status=PENDING_VERIFICATION' : null);
  const applications = merchants.data?.counts.PENDING_VERIFICATION ?? 0;
  const support = useApi<{counts: {open: number;};}>('/admin/support/cases?status=OPEN');
  const chats = useApi<unknown[]>('/admin/support/handovers?status=OPEN');
  const review = useApi<unknown[]>(isAdmin ? '/admin/refunds?status=NEEDS_REVIEW' : null);
  const failed = useApi<unknown[]>(isAdmin ? '/admin/refunds?status=FAILED' : null);
  const stuckRefunds = (review.data?.length ?? 0) + (failed.data?.length ?? 0);
  const payouts = useApi<{counts: Record<string, {count: number;}>;}>(isAdmin ? '/admin/payouts?status=SCHEDULED' : null);
  const waitingPayouts = payouts.data?.counts.SCHEDULED?.count ?? 0;
  return (
    <div className="flex min-h-screen w-full bg-canvas font-sans text-ink">
      <PortalSidebar variant="admin" badges={{ Moderation: waiting, Merchants: applications, Support: support.data?.counts.open ?? 0, 'WhatsApp chats': chats.data?.length ?? 0, Refunds: stuckRefunds, Payouts: waitingPayouts }} />
      <div className="flex min-w-0 flex-1 flex-col">
        <PortalHeader root={{ label: 'WakaTrade Admin', to: '/admin/moderation' }} crumbs={crumbs} />
        <main className={`mx-auto w-full flex-1 p-4 sm:p-6 ${wide ? 'max-w-7xl' : 'max-w-6xl'}`}>{children}</main>
      </div>
    </div>);

}
