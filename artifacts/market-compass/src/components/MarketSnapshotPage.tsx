import {Link} from 'wouter';
import {ArrowRight} from 'lucide-react';
import type {MarketSeries} from '@workspace/api-client-react';
import {approximateLocalValue,type FxReference} from '@/lib/fxRates';
const money = (amount: number, currency: string) => {
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency', currency, maximumFractionDigits: 2
    }).format(amount);
  } catch {
    return `${currency} ${amount.toFixed(2)}`;
  }
};
const latestDay = (market: MarketSeries) => {
  const last = market.candles?.at(-1)?.date;
  if (!last) return 'Unknown';
  const date = new Date(last);
  return Number.isNaN(date.getTime()) ? last : date.toLocaleDateString(undefined, {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC'
  });
};

export default function MarketSnapshotPage({market,currency,fxQuote}:{market:MarketSeries|null;currency:string;fxQuote?:FxReference|null}){
  const nativeClose = market?.candles?.at(-1)?.close;
  const localClose = typeof nativeClose === 'number' && market
    ? approximateLocalValue(nativeClose, market.currency, currency, fxQuote) : null;
  return <section className="min-w-0" aria-label="Market snapshot">
      <div className="flex items-center justify-end gap-2">
        <span className="mc-market-history-label">Historical only</span>
      </div>
      {market ? <div className="mt-3">
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-[20px] font-bold tracking-tight">{market.symbol}</span>
          <span className="text-[11px] text-muted-foreground">{market.currency}</span>
        </div>
        <p className="mt-1 text-[11px] text-muted-foreground">{market.candles?.length??0} saved daily candles · Last day {latestDay(market)} UTC</p>
        {localClose!==null&&<div className="mc-market-value">
          <span>{market.currency===currency?'Last saved close':'Approximate converted value'}</span>
          <strong>{money(localClose,currency)}</strong>
          {market.currency!==currency&&<small>Reference rate {fxQuote?.rateDate??'unavailable'} · Not executable</small>}
        </div>}
      </div> : <p className="mt-3 text-[12px] leading-5 text-muted-foreground">
        No market history saved yet. Visit Markets to select a symbol and save dated prices.
      </p>}
      <Link href="/markets" className="mc-app-market-link">Open markets <ArrowRight size={16} aria-hidden="true"/></Link>
    </section>;
}
