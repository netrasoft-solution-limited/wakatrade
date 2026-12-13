import { Link } from 'react-router-dom';
import { CheckCircle2Icon, CircleIcon, ChevronRightIcon } from 'lucide-react';
import { useApi } from '../../hooks/useApi';

type Setup = {done: boolean;steps: {id: string;done: boolean;link: string;}[];};

const TEXT: Record<string, {title: string;hint: string;}> = {
  approved: { title: 'Store approved by WakaTrade', hint: 'Usually within 2 working days. We’ll email you.' },
  product: { title: 'Add your first product', hint: 'Photos, price and stock. You can do this before approval.' },
  delivery: { title: 'Set delivery fees or pickup', hint: 'Choose the states you deliver to, or let customers collect.' },
  payout: { title: 'Add your payout bank account', hint: 'Where WakaTrade sends your money every week.' },
  live: { title: 'Get a product live', hint: 'Submit products for review; they go live once checked.' }
};

/** Seller Centre overview: what a new store still needs to do. Hidden once everything is done. */
export function SetupChecklist() {
  const res = useApi<Setup>('/merchant/settings/setup');
  const s = res.data;
  if (!s || s.done) return null;
  const left = s.steps.filter((x) => !x.done).length;
  return (
    <section className="mt-6 rounded-2xl border border-brand/40 bg-brand-soft/40 p-5" aria-labelledby="setup-heading">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="setup-heading" className="text-base font-semibold">Get your store ready to sell</h2>
        <p className="text-sm text-neutral-600">{s.steps.length - left} of {s.steps.length} done</p>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white" aria-hidden="true">
        <div className="h-full rounded-full bg-brand-dark" style={{ width: `${(s.steps.length - left) / s.steps.length * 100}%` }} />
      </div>
      <ol className="mt-4 flex flex-col gap-1">
        {s.steps.map((x) => {
          const t = TEXT[x.id] ?? { title: x.id, hint: '' };
          const Icon = x.done ? CheckCircle2Icon : CircleIcon;
          const body =
          <>
              <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${x.done ? 'text-brand-dark' : 'text-neutral-400'}`} aria-hidden="true" />
              <span className="min-w-0 flex-1">
                <span className={`block text-sm font-medium ${x.done ? 'text-neutral-500 line-through' : ''}`}>{t.title}</span>
                {!x.done && <span className="block text-xs text-neutral-600">{t.hint}</span>}
              </span>
            </>;
          // Approval isn't something the seller can click to do.
          return (
            <li key={x.id}>
              {x.done || x.id === 'approved' ?
              <div className="flex items-start gap-3 rounded-lg px-2 py-2"><span className="sr-only">{x.done ? 'Done: ' : 'To do: '}</span>{body}</div> :
              <Link to={x.link} className="flex items-start gap-3 rounded-lg px-2 py-2 hover:bg-white">
                  <span className="sr-only">To do: </span>{body}
                  <ChevronRightIcon className="mt-0.5 h-4 w-4 shrink-0 text-neutral-400" aria-hidden="true" />
                </Link>
              }
            </li>);

        })}
      </ol>
    </section>);

}
