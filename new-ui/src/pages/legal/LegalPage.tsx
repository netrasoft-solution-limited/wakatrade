import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { StoreLayout } from '../../components/storefront/StoreLayout';

import { CONTACT_EMAIL, LEGAL_UPDATED } from '../../data/company';

export function LegalPage({ title, intro, sections }: {title: string;intro: ReactNode;sections: {id: string;heading: string;body: ReactNode;}[];}) {
  return (
    <StoreLayout>
      <article className="mx-auto max-w-3xl px-5 py-10">
        <p className="text-sm text-neutral-500">Last updated {LEGAL_UPDATED}</p>
        <h1 className="mt-1 text-3xl font-medium">{title}</h1>
        <div className="mt-4 space-y-3 text-[15px] leading-relaxed text-neutral-700">{intro}</div>

        <nav aria-label="On this page" className="mt-6 rounded border border-neutral-200 p-4 text-sm">
          <p className="font-medium">On this page</p>
          <ol className="mt-2 list-decimal space-y-1 pl-5">
            {sections.map((s) => <li key={s.id}><a href={`#${s.id}`} className="underline-offset-2 hover:underline">{s.heading}</a></li>)}
          </ol>
        </nav>

        {sections.map((s, i) =>
        <section key={s.id} id={s.id} className="mt-8 scroll-mt-6">
            <h2 className="text-xl font-medium">{i + 1}. {s.heading}</h2>
            <div className="mt-2 space-y-3 text-[15px] leading-relaxed text-neutral-700 [&_li]:mt-1 [&_ul]:list-disc [&_ul]:pl-5">{s.body}</div>
          </section>
        )}

        <p className="mt-10 border-t border-neutral-200 pt-4 text-sm text-neutral-500">
          Questions? Email <a href={`mailto:${CONTACT_EMAIL}`} className="underline">{CONTACT_EMAIL}</a>. See also our{' '}
          {title.startsWith('Privacy') ? <Link to="/terms" className="underline">Terms of use</Link> : <Link to="/privacy" className="underline">Privacy policy</Link>}.
        </p>
      </article>
    </StoreLayout>);

}
