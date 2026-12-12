import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRightIcon } from 'lucide-react';

type SectionHeadingProps = {id: string;title: string;linkLabel?: string;linkTo?: string;controls?: ReactNode;};

export function SectionHeading({ id, title, linkLabel, linkTo = '/search', controls }: SectionHeadingProps) {
  return (
    <div className="flex items-center gap-7">
      <h2 id={id} className="text-2xl font-medium text-market-ink">{title}</h2>
      {linkLabel &&
      <Link to={linkTo} className="flex items-center gap-1 text-xs text-neutral-500 hover:text-market-ink">
          {linkLabel}
          <ChevronRightIcon className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      }
      {controls && <div className="ml-auto flex gap-1.5">{controls}</div>}
    </div>);

}
