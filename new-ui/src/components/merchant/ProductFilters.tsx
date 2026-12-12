import { SlidersHorizontalIcon } from 'lucide-react';
import { merchantPriceRanges, stockLevels } from '../../data/merchantProducts';
import { useMerchantStore } from '../../state/MerchantProductsStore';
import type { MerchantFilterKey, MerchantFilters } from '../../hooks/useMerchantProducts';

type ProductFiltersProps = {
  filters: MerchantFilters;
  activeCount: number;
  onToggle: (key: MerchantFilterKey, value: string) => void;
  onClear: () => void;
};

export function ProductFilters({ filters, activeCount, onToggle, onClear }: ProductFiltersProps) {
  const merchantCategories = useMerchantStore().categories.map((c) => c.name);
  return (
    <div className="rounded-2xl border border-line bg-white p-6">
      <div className="flex items-center justify-between">
        <h2 className="flex items-center gap-2 text-base font-semibold text-ink">
          <SlidersHorizontalIcon className="h-4 w-4" aria-hidden="true" />
          Filters
        </h2>
        <button
          type="button"
          onClick={onClear}
          disabled={activeCount === 0}
          className="text-xs font-semibold text-brand-dark underline underline-offset-2 hover:text-brand disabled:cursor-not-allowed disabled:text-muted disabled:no-underline">

          Clear all
        </button>
      </div>

      <Group title="Stock">
        {stockLevels.map((s) =>
        <Checkbox key={s.id} label={s.label} checked={filters.stock.includes(s.id)} onChange={() => onToggle('stock', s.id)} />
        )}
      </Group>

      <Group title="Category">
        {merchantCategories.map((c) =>
        <Checkbox key={c} label={c} checked={filters.categories.includes(c)} onChange={() => onToggle('categories', c)} />
        )}
      </Group>

      <Group title="Price">
        {merchantPriceRanges.map((r) =>
        <Checkbox key={r.id} label={r.label} checked={filters.prices.includes(r.id)} onChange={() => onToggle('prices', r.id)} />
        )}
      </Group>
    </div>);

}

function Group({ title, children }: {title: string;children: React.ReactNode;}) {
  return (
    <fieldset className="mt-6">
      <legend className="text-[15px] font-semibold text-ink">{title}</legend>
      <div className="flex flex-col gap-2.5 pt-3">{children}</div>
    </fieldset>);

}

function Checkbox({ label, checked, onChange }: {label: string;checked: boolean;onChange: () => void;}) {
  return (
    <label className="flex cursor-pointer items-center gap-3 text-[15px] text-ink">
      <input type="checkbox" checked={checked} onChange={onChange} className="h-4 w-4 cursor-pointer rounded accent-brand" />
      {label}
    </label>);

}
