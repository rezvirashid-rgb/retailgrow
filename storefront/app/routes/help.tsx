import { useLoaderData, type LoaderFunctionArgs, type MetaArgs } from 'react-router';
import { ask, load, ShopError } from '../lib/api.server';
import { useInfo, useMoney } from '../lib/shop';

const TITLES: Record<string, string> = { delivery: 'Delivery', returns: 'Returns', about: 'About us', privacy: 'Privacy', terms: 'Terms' };
export async function loader({ request, params }: LoaderFunctionArgs) {
  const name = params.name!;
  // The delivery page also has the list of areas, so it exists even without words of its own.
  if (name === 'delivery') return { name, text: await ask<{ text: string }>(request, '/policies/delivery').then((r) => r.text, (e) => { if (e instanceof ShopError) return ''; throw e; }) };
  return { name, text: (await load<{ text: string }>(request, `/policies/${encodeURIComponent(name)}`)).text };
}
export const meta = ({ loaderData, matches }: MetaArgs<typeof loader>) => [{ title: `${TITLES[loaderData?.name ?? ''] ?? 'Help'} | ${(matches[0]?.loaderData as any)?.info.name ?? ''}` }];
export default function Help() {
  const { name, text } = useLoaderData<typeof loader>(), { info } = useInfo(), money = useMoney();
  return <article className="wrap max-w-2xl pt-8"><h1 className="text-3xl font-bold">{TITLES[name]}</h1>
    {text && <p className="mt-4 whitespace-pre-line">{text}</p>}
    {name === 'delivery' && (info.delivery ? <ul className="mt-6 divide-y divide-line border-y border-line">{info.delivery.zones.map((z) => <li key={z.name} className="py-4"><h2 className="text-lg font-semibold">{z.name}</h2>{z.areas.length > 0 && <p className="text-sm text-soft">{z.areas.join(', ')}</p>}<p>{z.price ? money(z.price) : 'Free'}{z.freeAbove != null && z.price > 0 && `, free above ${money(z.freeAbove)}`}. {z.daysMin === z.daysMax ? z.daysMin : `${z.daysMin} to ${z.daysMax}`} days.</p></li>)}</ul> : <p className="mt-4 text-soft">We do not deliver yet. Collect your order from a store.</p>)}
  </article>;
}
