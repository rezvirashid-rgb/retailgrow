import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ListPage } from '@/components/list-page';
import { Dialog, toast } from '@/components/overlay';
import { Button, errorText, Status, TextArea } from '@/components/ui';
import { api } from '@/services/api';
import { dateTime } from '@/utils/format';

interface Review { id: number; title: string; customerName: string; rating: number; body: string | null; reply: string | null; status: string; createdAt: string }
export function OnlineReviews() {
  const client = useQueryClient(), [open, setOpen] = useState<Review | null>(null), [reply, setReply] = useState('');
  const decide = async (status: 'PUBLISHED' | 'REJECTED') => { try { await api.post(`/online/reviews/${open!.id}`, { status, reply: reply || null }); await client.invalidateQueries({ queryKey: ['online'] }); toast(status === 'PUBLISHED' ? 'Review published' : 'Review refused'); setOpen(null); } catch (e) { toast(errorText(e), true); } };
  return <><ListPage<Review> title="Reviews" path="/online/reviews" byStore={false} note="Only people who received the product can write one. It shows after you publish it." onOpen={(r) => { setOpen(r); setReply(r.reply ?? ''); }}
    filters={[{ name: 'status', label: 'All reviews', options: [['PENDING', 'Waiting'], ['PUBLISHED', 'Published'], ['REJECTED', 'Refused']] }]}
    columns={[{ key: 'title', header: 'Product', cell: (r) => <button className="text-left font-semibold" onClick={() => { setOpen(r); setReply(r.reply ?? ''); }}>{r.title}</button> }, { key: 'who', header: 'Customer', cell: (r) => r.customerName }, { key: 'rating', header: 'Rating', sort: 'rating', cell: (r) => `${r.rating} of 5` }, { key: 'when', header: 'Written', sort: 'createdAt', cell: (r) => dateTime(r.createdAt) }, { key: 'status', header: 'Status', cell: (r) => <Status value={r.status} /> }]} />
    {open && <Dialog open title={`${open.customerName} on ${open.title}`} onClose={() => setOpen(null)} footer={<><Button onClick={() => void decide('REJECTED')}>Refuse</Button><Button variant="primary" onClick={() => void decide('PUBLISHED')}>Publish</Button></>}>
      <p className="font-semibold">{open.rating} of 5</p><p className="mb-4 whitespace-pre-line">{open.body ?? 'No words, only a rating.'}</p>
      <TextArea label="Your answer, shown under the review" optional value={reply} maxLength={1000} onChange={(e) => setReply(e.target.value)} /></Dialog>}
  </>;
}
