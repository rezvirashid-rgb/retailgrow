import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink } from 'lucide-react';
import { toast } from '@/components/overlay';
import { Load } from '@/components/record';
import { Button, Card, errorText, Form, Input, Select } from '@/components/ui';
import { api } from '@/services/api';
import { Check, PerShop } from './api';

interface Category { id: number; name: string; slug: string; scene: string; intro: string | null; hidden: boolean }
export function Rooms() {
  const client = useQueryClient(), q = useQuery({ queryKey: ['online', 'categories'], queryFn: () => api.get<Category[]>('/online/categories') }), detail = (id: number) => api.get<{ previewUrl: string }>(`/online/shops/${id}`);
  return <PerShop title="Rooms" note="Each category is a room customers walk through. The room, words and address are shared by your shops.">{(shop, all) => <Load query={q}>{(rows) => {
    // The preview link carries a short-lived pass, so a closed shop can be looked at too.
    const look = async (c: Category) => { const tab = window.open('', '_blank'); try { const { previewUrl } = await detail(shop.id), u = new URL(previewUrl); u.pathname = `/c/${c.slug}`; if (tab) tab.location.href = u.href; } catch (e) { tab?.close(); toast(errorText(e), true); } };
    return <div className="grid items-start gap-4 lg:grid-cols-2">{rows.map((c) => <Card key={c.id} title={c.name} actions={<Button size="sm" icon={ExternalLink} onClick={() => void look(c)}>Walk it</Button>}>
      <Form onSubmit={async (v) => { await api.patch(`/online/categories/${c.id}`, { scene: v.scene, intro: v.intro || null, slug: v.slug, hidden: v.hidden === 'on' }); await client.invalidateQueries({ queryKey: ['online'] }); toast(`${c.name} saved`); }}>{(busy) => <>
        <Select label="Room" name="scene" defaultValue={c.scene}>{all.scenes.map((s) => <option key={s.code} value={s.code}>{s.name}: {s.hint}</option>)}</Select>
        <Input label="A few words" name="intro" optional defaultValue={c.intro ?? ''} maxLength={300} />
        <Input label="Web address" name="slug" defaultValue={c.slug} maxLength={120} />
        <Check label="Hide this category online" name="hidden" defaultChecked={c.hidden} />
        <Button type="submit" busy={busy}>Save</Button></>}</Form></Card>)}</div>;
  }}</Load>}</PerShop>;
}
