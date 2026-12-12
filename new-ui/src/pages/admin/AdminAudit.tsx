import { Link } from 'react-router-dom';
import { ScrollTextIcon } from 'lucide-react';
import { AdminShell } from '../../components/admin/AdminShell';
import { Pill } from '../../components/merchant/OrderBadges';
import { formatDateTime } from '../../hooks/useNow';
import { useApi } from '../../hooks/useApi';

/** GET /admin/audit — the append-only audit log (PRD §16.5). */
type AuditEntry = {
  id: string;
  at: string;
  action: string;
  actor: string | null;
  actorRole: string;
  targetType: string;
  targetId: string;
  data: Record<string, string> | null;
};

const actionMeta: Record<string, [string, 'green' | 'red' | 'blue' | 'amber']> = {
  'listing.approved': ['Listing approved', 'green'],
  'listing.rejected': ['Listing rejected', 'red'],
  'listing.removed': ['Listing taken down', 'red'],
  'revision.approved': ['Changes approved', 'green'],
  'revision.rejected': ['Changes rejected', 'red'],
  'refund.retry': ['Refund resent', 'amber'],
  'refund.link': ['Refund linked', 'blue'],
  'refund.send_now': ['Refund sent early', 'amber']
};

export function AdminAudit() {
  const res = useApi<AuditEntry[]>('/admin/audit');
  return (
    <AdminShell crumbs={[{ label: 'Audit log', icon: ScrollTextIcon }]}>
      <h1 className="text-2xl font-semibold tracking-tight">Audit log</h1>
      <p className="mt-1 text-sm text-neutral-600">Every admin decision, newest first. Entries can’t be edited or deleted.</p>
      <div className="mt-6 overflow-x-auto rounded-2xl border border-line bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-line bg-canvas text-xs text-neutral-600">
            <tr>
              <th scope="col" className="px-4 py-3 font-medium">When</th>
              <th scope="col" className="px-4 py-3 font-medium">Who</th>
              <th scope="col" className="px-4 py-3 font-medium">Action</th>
              <th scope="col" className="px-4 py-3 font-medium">Target</th>
              <th scope="col" className="px-4 py-3 font-medium">Note</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line align-top">
            {!res.data &&
            <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-neutral-600">{res.error?.message ?? 'Loading…'}</td>
              </tr>
            }
            {res.data?.length === 0 &&
            <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-neutral-600">No decisions recorded yet.</td>
              </tr>
            }
            {res.data?.map((e) => {
              const [label, tone] = actionMeta[e.action] ?? [e.action, 'blue'];
              return (
                <tr key={e.id}>
                  <td className="whitespace-nowrap px-4 py-3 text-neutral-700">{formatDateTime(e.at)}</td>
                  <td className="px-4 py-3">
                    <p className="whitespace-nowrap">{e.actor ?? 'System'}</p>
                    <p className="text-xs text-neutral-600">{e.actorRole.toLowerCase()}</p>
                  </td>
                  <td className="px-4 py-3"><Pill label={label} tone={tone} /></td>
                  <td className="px-4 py-3">
                    {e.targetType === 'Product' ?
                    <Link to={`/admin/moderation/${e.targetId}`} className="text-brand-dark hover:underline">Listing</Link> :
                    <p>{e.targetType}</p>
                    }
                    <p className="font-mono text-xs text-neutral-600">{e.targetId.slice(0, 8)}</p>
                  </td>
                  <td className="max-w-xs px-4 py-3 text-neutral-700">{e.data?.note ?? '—'}</td>
                </tr>);

            })}
          </tbody>
        </table>
      </div>
    </AdminShell>);

}
