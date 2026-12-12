import type { ReactNode } from 'react';
import { PortalHeader, type Crumb } from '../portal/PortalHeader';
import { PortalSidebar } from '../portal/PortalSidebar';
import { useApi } from '../../hooks/useApi';

export function AdminShell({ crumbs, children, wide }: {crumbs: Crumb[];children: ReactNode;wide?: boolean;}) {
  const queue = useApi<{counts: {new: number;edit: number;};}>('/admin/moderation');
  const waiting = queue.data ? queue.data.counts.new + queue.data.counts.edit : 0;
  return (
    <div className="flex min-h-screen w-full bg-canvas font-sans text-ink">
      <PortalSidebar variant="admin" badges={{ Moderation: waiting }} />
      <div className="flex min-w-0 flex-1 flex-col">
        <PortalHeader root={{ label: 'WakaTrade Admin', to: '/admin/moderation' }} crumbs={crumbs} />
        <main className={`mx-auto w-full flex-1 p-4 sm:p-6 ${wide ? 'max-w-7xl' : 'max-w-6xl'}`}>{children}</main>
      </div>
    </div>);

}
