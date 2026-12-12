import { fromSummary, type ApiPage, type ApiSummary } from '../data/catalogue';
import { CategoryRow } from '../components/storefront/CategoryRow';
import { HeroBanners } from '../components/storefront/HeroBanners';
import { ProductTile } from '../components/storefront/ProductTile';
import { SectionHeading } from '../components/storefront/SectionHeading';
import { StoreLayout } from '../components/storefront/StoreLayout';
import { LoadProblem, TileSkeletons } from '../components/storefront/LoadState';
import { useApi } from '../hooks/useApi';

export function Storefront() {
  const res = useApi<ApiPage<ApiSummary>>('/products?sort=popular&pageSize=12');
  // The API lists in-stock items first; the storefront shows only those.
  const popular = (res.data?.items ?? []).map(fromSummary).filter((p) => p.inStock).slice(0, 8);

  return (
    <StoreLayout>
      <HeroBanners />
      <CategoryRow />
      <section className="mx-auto max-w-[1240px] px-5 pb-20 pt-6" aria-labelledby="popular-heading">
        <SectionHeading id="popular-heading" title="Popular right now" linkLabel="See all" linkTo="/search" />
        {res.error ?
        <LoadProblem error={res.error} onRetry={res.reload} /> :
        !res.data ?
        <TileSkeletons count={8} /> :

        <ul className="mt-6 grid grid-cols-2 gap-x-5 gap-y-8 sm:grid-cols-3 lg:grid-cols-4">
            {popular.map((p) =>
          <li key={p.id}>
                <ProductTile product={p} />
              </li>
          )}
          </ul>
        }
      </section>
    </StoreLayout>);

}
