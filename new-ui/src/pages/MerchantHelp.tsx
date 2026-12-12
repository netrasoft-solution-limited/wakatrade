import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ChevronRightIcon, InfoIcon, LifeBuoyIcon, SearchIcon } from 'lucide-react';
import { PortalHeader } from '../components/portal/PortalHeader';
import { PortalSidebar } from '../components/portal/PortalSidebar';
import { Pill } from '../components/merchant/OrderBadges';
import { HELP_TOPICS, helpGuides, type HelpFacts, type HelpTopic } from '../data/helpGuides';
import { CASE_STATUS, SUPPORT_TOPICS, type CaseSummary, type SupportTopic } from '../data/support';
import { useApi } from '../hooks/useApi';
import { api, errorMessage } from '../lib/api';

const when = (iso: string) => new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', timeZone: 'Africa/Lagos' });

/** Seller Centre → Help: guides to how WakaTrade works, and cases with WakaTrade support. */
export function MerchantHelp() {
  const [params] = useSearchParams();
  const facts = useApi<HelpFacts>('/merchant/support/facts');
  const cases = useApi<CaseSummary[]>('/merchant/support/cases');
  const [query, setQuery] = useState('');
  const [topic, setTopic] = useState<HelpTopic | 'all'>('all');
  const [writing, setWriting] = useState(params.get('new') === '1');

  const guides = useMemo(() => facts.data ? helpGuides(facts.data) : [], [facts.data]);
  const q = query.trim().toLowerCase();
  const shown = guides.filter((g) =>
  (topic === 'all' || g.topic === topic) && (
  !q || `${g.title} ${g.body.join(' ')}`.toLowerCase().includes(q))
  );
  const list = cases.data ?? [];
  const openCases = list.filter((c) => c.status !== 'RESOLVED');
  const solved = list.filter((c) => c.status === 'RESOLVED').slice(0, 5);

  return (
    <div className="flex min-h-screen w-full bg-canvas font-sans text-ink">
      <PortalSidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <PortalHeader crumbs={[{ label: 'Help', icon: InfoIcon }]} />
        <main className="mx-auto w-full max-w-6xl flex-1 p-4 sm:p-6">
          <h1 className="text-2xl font-semibold tracking-tight">Help</h1>
          <p className="mt-1 text-sm text-neutral-600">How WakaTrade works for sellers, and a direct line to our support team.</p>

          <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_340px]">
            <section aria-labelledby="guides-heading" className="min-w-0">
              <h2 id="guides-heading" className="sr-only">Guides</h2>
              <div className="relative">
                <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400" aria-hidden="true" />
                <label htmlFor="help-search" className="sr-only">Search the guides</label>
                <input id="help-search" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search, e.g. refund, commission, invite" className="h-11 w-full rounded-xl border border-line bg-white pl-9 pr-3 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20" />
              </div>
              <div role="tablist" aria-label="Topics" className="mt-3 flex flex-wrap gap-1">
                {[{ id: 'all' as const, label: 'All' }, ...HELP_TOPICS].map((t) =>
                <button key={t.id} role="tab" aria-selected={topic === t.id} onClick={() => setTopic(t.id)} className={`h-8 rounded-full px-3 text-sm font-medium ring-1 ${topic === t.id ? 'bg-ink text-white ring-ink' : 'bg-white text-neutral-700 ring-line hover:bg-canvas'}`}>
                    {t.label}
                  </button>
                )}
              </div>

              <div className="mt-4">
                {facts.error ?
                <p role="alert" className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{facts.error.message}</p> :
                !facts.data ?
                <p className="rounded-2xl border border-line bg-white px-6 py-12 text-center text-sm text-neutral-600" aria-busy="true">Loading guides…</p> :
                shown.length === 0 ?
                <div className="rounded-2xl border border-dashed border-neutral-300 bg-white px-6 py-10 text-center text-sm text-neutral-600">
                    No guide matches “{query}”.{' '}
                    <button type="button" onClick={() => setWriting(true)} className="font-medium text-brand-dark hover:underline">Ask support instead</button>
                  </div> :

                <ul className="flex flex-col gap-2">
                    {shown.map((g) =>
                  <li key={g.id}>
                        <details open={!!q} className="group rounded-2xl border border-line bg-white open:shadow-sm">
                          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-medium [&::-webkit-details-marker]:hidden">
                            <span>{g.title}</span>
                            <ChevronRightIcon className="h-4 w-4 shrink-0 text-neutral-400 transition-transform group-open:rotate-90" aria-hidden="true" />
                          </summary>
                          <div className="border-t border-line px-4 py-3 text-sm leading-relaxed text-neutral-700">
                            {g.body.some((l) => l.startsWith('• ')) ?
                        <ul className="list-disc space-y-1 pl-5">
                                {g.body.filter((l) => l.startsWith('• ')).map((l) => <li key={l}>{l.slice(2)}</li>)}
                              </ul> :
                        null}
                            {g.body.filter((l) => !l.startsWith('• ')).map((l) => <p key={l} className="mt-2 first:mt-0">{l}</p>)}
                            {g.link && <Link to={g.link.to} className="mt-3 inline-flex text-sm font-medium text-brand-dark hover:underline">{g.link.label} →</Link>}
                          </div>
                        </details>
                      </li>
                  )}
                  </ul>
                }
              </div>
            </section>

            <aside className="flex flex-col gap-4">
              <section aria-labelledby="contact-heading" className="rounded-2xl border border-line bg-white p-4">
                <h2 id="contact-heading" className="flex items-center gap-2 font-medium"><LifeBuoyIcon className="h-4 w-4 text-brand-dark" aria-hidden="true" />Contact WakaTrade support</h2>
                <p className="mt-1 text-sm text-neutral-600">Open a case and we’ll reply here, by email and in your notifications. We answer {facts.data?.supportHours ?? 'Monday to Saturday, 8am to 8pm (Lagos time)'}.</p>
                {!writing && <button type="button" onClick={() => setWriting(true)} className="mt-3 h-9 w-full rounded-lg bg-brand-dark text-sm font-medium text-white hover:bg-brand">Open a case</button>}
                {writing && <NewCaseForm initialOrder={params.get('order') ?? ''} onCancel={() => setWriting(false)} />}
              </section>

              <section aria-labelledby="cases-heading" className="rounded-2xl border border-line bg-white p-4">
                <h2 id="cases-heading" className="font-medium">Your cases</h2>
                {cases.error ?
                <p role="alert" className="mt-2 text-sm text-red-700">{cases.error.message}</p> :
                !cases.data ?
                <p className="mt-2 text-sm text-neutral-600" aria-busy="true">Loading…</p> :
                list.length === 0 ?
                <p className="mt-2 text-sm text-neutral-600">No cases yet.</p> :

                <>
                    <CaseList items={openCases} empty="Nothing open." />
                    {solved.length > 0 && <>
                        <h3 className="mt-4 text-xs font-medium uppercase tracking-wide text-neutral-500">Recently solved</h3>
                        <CaseList items={solved} />
                      </>}
                  </>
                }
              </section>
            </aside>
          </div>
        </main>
      </div>
    </div>);

}

function CaseList({ items, empty }: {items: CaseSummary[];empty?: string;}) {
  if (!items.length) return empty ? <p className="mt-2 text-sm text-neutral-600">{empty}</p> : null;
  return (
    <ul className="mt-2 divide-y divide-line">
      {items.map((c) => {
        const st = CASE_STATUS[c.status];
        return (
          <li key={c.ref}>
            <Link to={`/merchant/help/cases/${c.ref}`} className="block py-2.5 hover:bg-canvas/60">
              <span className="flex items-start justify-between gap-2">
                <span className="min-w-0 text-sm font-medium">{c.subject}</span>
                <Pill label={st.store} tone={st.tone} />
              </span>
              <span className="mt-0.5 block text-xs text-neutral-500">{c.ref} · {c.topicLabel} · {when(c.lastMessageAt)}</span>
            </Link>
          </li>);

      })}
    </ul>);

}

const field = 'mt-1 w-full rounded-lg border border-line bg-white px-3 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20';

function NewCaseForm({ initialOrder, onCancel }: {initialOrder: string;onCancel: () => void;}) {
  const navigate = useNavigate();
  const [topic, setTopic] = useState<SupportTopic>(initialOrder ? 'ORDERS' : 'OTHER');
  const [subject, setSubject] = useState('');
  const [orderRef, setOrderRef] = useState(initialOrder);
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = () => {
    setBusy(true);
    setError('');
    api<{ref: string;}>('/merchant/support/cases', { body: { topic, subject: subject.trim(), body: body.trim(), orderRef: orderRef.trim() || undefined } }).
    then((c) => navigate(`/merchant/help/cases/${c.ref}`)).
    catch((e: unknown) => {setError(errorMessage(e));setBusy(false);});
  };

  return (
    <form onSubmit={(e) => {e.preventDefault();submit();}} className="mt-3 flex flex-col gap-3" aria-label="New support case">
      <div>
        <label htmlFor="sc-topic" className="text-xs font-medium">What’s it about?</label>
        <select id="sc-topic" value={topic} onChange={(e) => setTopic(e.target.value as SupportTopic)} className={`${field} h-9`}>
          {SUPPORT_TOPICS.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
        </select>
      </div>
      <div>
        <label htmlFor="sc-subject" className="text-xs font-medium">Title</label>
        <input id="sc-subject" required minLength={5} maxLength={120} value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="e.g. Customer says parcel didn’t arrive" className={`${field} h-9`} />
      </div>
      <div>
        <label htmlFor="sc-order" className="text-xs font-medium">Order reference (optional)</label>
        <input id="sc-order" value={orderRef} onChange={(e) => setOrderRef(e.target.value.toUpperCase())} maxLength={20} placeholder="WT-261212-K7Q2M9" className={`${field} h-9 font-mono`} />
      </div>
      <div>
        <label htmlFor="sc-body" className="text-xs font-medium">What happened, and what do you need?</label>
        <textarea id="sc-body" required minLength={10} maxLength={3000} rows={5} value={body} onChange={(e) => setBody(e.target.value)} className={`${field} py-2`} />
      </div>
      {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={busy} className="h-9 flex-1 rounded-lg bg-brand-dark text-sm font-medium text-white hover:bg-brand disabled:opacity-50">{busy ? 'Sending…' : 'Send to support'}</button>
        <button type="button" onClick={onCancel} className="h-9 rounded-lg px-3 text-sm font-medium hover:bg-canvas">Cancel</button>
      </div>
    </form>);

}
