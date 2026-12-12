import { featuredBrands } from '../../data/storefront';
import { SectionHeading } from './SectionHeading';

export function FeaturedBrands() {
  return (
    <section className="mx-auto max-w-[1240px] px-5 pb-20 pt-6" aria-labelledby="brands-heading">
      <SectionHeading id="brands-heading" title="Featured Brands" linkLabel="All Offers" />
      <ul className="mt-6 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
        {featuredBrands.map((b) =>
        <li key={b.id}>
            <a href="#" onClick={(e) => e.preventDefault()} className="group block">
              <div className="aspect-[4/3] overflow-hidden rounded bg-market-paper">
                <img
                src={b.image}
                alt={`${b.name} products`}
                loading="lazy"
                className="h-full w-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.03]" />
              
              </div>
              <p className="mt-3 text-base font-medium text-market-ink">{b.name}</p>
              <p className="text-sm text-neutral-500">{b.offer}</p>
            </a>
          </li>
        )}
      </ul>
    </section>);

}