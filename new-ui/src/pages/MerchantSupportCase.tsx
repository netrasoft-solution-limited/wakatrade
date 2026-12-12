import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { InfoIcon } from 'lucide-react';
import { PortalHeader } from '../components/portal/PortalHeader';
import { PortalSidebar } from '../components/portal/PortalSidebar';
import { LoadProblem } from '../components/storefront/LoadState';
import { CaseThread } from '../components/support/CaseThread';
import type { CaseDetail } from '../data/support';
import { useApi } from '../hooks/useApi';

/** Seller Centre → Help → one support case. */
export function MerchantSupportCase() {
  const { ref = '' } = useParams();
  const res = useApi<CaseDetail>(`/merchant/support/cases/${encodeURIComponent(ref)}`);
  const [c, setC] = useState<CaseDetail>();
  useEffect(() => {
    if (res.data) setC(res.data);
  }, [res.data]);

  return (
    <div className="flex min-h-screen w-full bg-canvas font-sans text-ink">
      <PortalSidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <PortalHeader crumbs={[{ label: 'Help', icon: InfoIcon, to: '/merchant/help' }, { label: ref }]} />
        <main className="mx-auto w-full max-w-3xl flex-1 p-4 sm:p-6">
          <Link to="/merchant/help" className="text-sm text-neutral-600 hover:text-ink">← All help and cases</Link>
          <div className="mt-4">
            {res.error ?
            <LoadProblem error={res.error} onRetry={() => void res.reload()} /> :
            !c ?
            <p className="rounded-2xl border border-line bg-white px-6 py-16 text-center text-sm text-neutral-600" aria-busy="true">Loading…</p> :
            <CaseThread c={c} side="store" base={`/merchant/support/cases/${c.ref}`} onChanged={setC} />
            }
          </div>
        </main>
      </div>
    </div>);

}
