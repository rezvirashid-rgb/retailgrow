import { Compass } from 'lucide-react';
import { useRouteError } from 'react-router';
import { Button, Empty, Failed, LinkButton } from '@/components/ui';
export const Missing = () => <Empty className="py-24" icon={Compass} title="There is no page here" action={<LinkButton to="/" variant="primary">Go to the start page</LinkButton>}>The link may be old, or you may not have access to it.</Empty>;
/** A failed import usually means a new version was released while this tab was open. */
export function Crash() { const e = useRouteError(), stale = e instanceof Error && /dynamically imported|module script/i.test(e.message); return <main className="grid min-h-dvh place-items-center"><div className="text-center"><Failed error={stale ? new Error('A new version is available.') : new Error('This page stopped working.')} /><Button variant="primary" onClick={() => location.reload()}>Reload the page</Button></div></main>; }
