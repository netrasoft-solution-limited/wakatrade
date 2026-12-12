import { useRef } from 'react';
import { Link } from 'react-router-dom';
import {
  CableIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CoffeeIcon,
  CookieIcon,
  CupSodaIcon,
  Gamepad2Icon,
  HeadphonesIcon,
  KeyboardIcon,
  WatchIcon,
  type LucideIcon } from
'lucide-react';
import { storefrontCategories } from '../../data/catalogue';
import { ArrowButton } from './HeroBanners';
import { SectionHeading } from './SectionHeading';
import { categoryPath } from './StoreHeader';

const icons: Record<string, LucideIcon> = {
  Audio: HeadphonesIcon,
  'Computer Accessories': KeyboardIcon,
  Gaming: Gamepad2Icon,
  Wearables: WatchIcon,
  'Cables & Adapters': CableIcon,
  Drinks: CupSodaIcon,
  'Tea & Coffee': CoffeeIcon,
  Snacks: CookieIcon
};

export function CategoryRow() {
  const ref = useRef<HTMLUListElement>(null);
  const scroll = (dir: 1 | -1) => ref.current?.scrollBy({ left: dir * 300, behavior: 'smooth' });

  return (
    <section className="mx-auto max-w-[1240px] px-5 pt-16" aria-labelledby="browse-heading">
      <SectionHeading
        id="browse-heading"
        title="Browse by Category"
        linkLabel="All products"
        linkTo="/search"
        controls={
        <>
            <ArrowButton label="Scroll categories left" onClick={() => scroll(-1)}>
              <ChevronLeftIcon className="h-3.5 w-3.5" />
            </ArrowButton>
            <ArrowButton label="Scroll categories right" onClick={() => scroll(1)} accent>
              <ChevronRightIcon className="h-3.5 w-3.5" />
            </ArrowButton>
          </>
        } />

      <ul ref={ref} className="no-scrollbar -mx-2 mt-6 flex snap-x gap-4 overflow-x-auto px-2 pb-8 pt-2">
        {storefrontCategories.map((c) => {
          const Icon = icons[c] ?? CookieIcon;
          return (
            <li key={c} className="w-[132px] shrink-0 snap-start">
              <Link
                to={categoryPath(c)}
                className="group flex h-[176px] flex-col items-center justify-center gap-5 rounded bg-market-paper px-3 text-center transition-[background-color,box-shadow,transform] duration-200 ease-out hover:-translate-y-1 hover:bg-white hover:shadow-[0_18px_40px_-16px_rgba(31,42,55,0.25)]">

                <span className="relative">
                  <span className="absolute -right-1 bottom-0 h-6 w-6 rounded-full bg-market-amber/80" aria-hidden="true" />
                  <Icon className="relative h-11 w-11 text-market-ink" strokeWidth={1.4} aria-hidden="true" />
                </span>
                <span className="text-sm font-medium leading-snug text-market-ink">{c}</span>
              </Link>
            </li>);

        })}
      </ul>
    </section>);

}
