import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BellIcon, ChevronRightIcon } from 'lucide-react';
import { PortalHeader } from '../components/portal/PortalHeader';
import { PortalSidebar } from '../components/portal/PortalSidebar';
import { kindOf, type AppNotification, type NotificationFeed } from '../data/notifications';
import { formatDateTime, timeAgo, useNow } from '../hooks/useNow';
import { api, errorMessage } from '../lib/api';

const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();

function groupLabel(iso: string, now: number) {
  const d = new Date(iso);
  const today = new Date(now);
  const yesterday = new Date(now - 86_400_000);
  if (sameDay(d, today)) return 'Today';
  if (sameDay(d, yesterday)) return 'Yesterday';
  return d.toLocaleDateString('en-NG', { weekday: 'long', day: 'numeric', month: 'long' });
}

/** Seller Centre → Notifications: everything that happened in the store, newest first. */
export function MerchantNotifications() {
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [items, setItems] = useState<AppNotification[] | null>(null);
  const [unread, setUnread] = useState(0);
  const [nextBefore, setNextBefore] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const now = useNow(60_000);

  const load = (before?: string) => {
    setBusy(true);
    const q = new URLSearchParams({ ...(unreadOnly ? { unread: 'true' } : {}), ...(before ? { before } : {}) });
    api<NotificationFeed>(`/merchant/notifications?${q.toString()}`).
    then((f) => {
      setItems((xs) => before && xs ? [...xs, ...f.items] : f.items);
      setUnread(f.unread);
      setNextBefore(f.nextBefore);
      setError('');
    }).
    catch((e: unknown) => setError(errorMessage(e))).
    finally(() => setBusy(false));
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {setItems(null);load();}, [unreadOnly]);

  const open = (n: AppNotification) => {
    if (!n.read) {
      void api(`/merchant/notifications/${n.id}/read`, { method: 'POST' });
      setItems((xs) => xs?.map((x) => x.id === n.id ? { ...x, read: true } : x) ?? null);
      setUnread((u) => Math.max(0, u - 1));
    }
    if (n.link) navigate(n.link);
  };

  const markAll = () =>
  void api('/merchant/notifications/read-all', { method: 'POST' }).then(() => {
    setUnread(0);
    setItems((xs) => unreadOnly ? [] : xs?.map((x) => ({ ...x, read: true })) ?? null);
  });

  let lastGroup = '';

  return (
    <div className="flex min-h-screen w-full bg-canvas font-sans text-ink">
      <PortalSidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <PortalHeader crumbs={[{ label: 'Notifications', icon: BellIcon }]} />
        <main className="mx-auto w-full max-w-3xl flex-1 p-4 sm:p-6">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight">Notifications</h1>
              <p className="mt-1 text-sm text-neutral-600">New orders, deadlines, stock and listing updates. Each person on your team has their own.</p>
            </div>
            {unread > 0 && <button type="button" onClick={markAll} className="h-9 rounded-lg border border-line bg-white px-3 text-sm font-medium hover:bg-canvas">Mark all as read</button>}
          </div>

          <div role="tablist" aria-label="Show" className="mt-6 flex gap-1">
            {[{ id: false, label: 'All' }, { id: true, label: `Unread${unread ? ` (${unread})` : ''}` }].map((t) =>
            <button
              key={String(t.id)}
              role="tab"
              aria-selected={unreadOnly === t.id}
              onClick={() => setUnreadOnly(t.id)}
              className={`h-8 rounded-full px-3 text-sm font-medium ring-1 ${unreadOnly === t.id ? 'bg-ink text-white ring-ink' : 'bg-white text-neutral-700 ring-line hover:bg-canvas'}`}>

                {t.label}
              </button>
            )}
          </div>

          <div className="mt-4">
            {error ?
            <p role="alert" className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</p> :
            items === null ?
            <p className="rounded-2xl border border-line bg-white px-6 py-16 text-center text-sm text-neutral-600" aria-busy="true">Loading…</p> :
            items.length === 0 ?
            <div className="flex flex-col items-center rounded-2xl border border-dashed border-neutral-300 bg-white px-6 py-16 text-center">
                <BellIcon className="h-10 w-10 text-muted" aria-hidden="true" />
                <p className="mt-3 text-sm text-neutral-600">{unreadOnly ? 'You’re all caught up.' : 'Nothing yet. New orders and alerts will appear here.'}</p>
              </div> :

            <div className="overflow-hidden rounded-2xl border border-line bg-white">
                {items.map((n) => {
                const group = groupLabel(n.createdAt, now);
                const header = group !== lastGroup ? group : null;
                lastGroup = group;
                const k = kindOf(n.kind);
                const Icon = k.icon;
                return (
                  <div key={n.id}>
                      {header && <p className="border-b border-line bg-canvas px-5 py-2 text-xs font-medium text-neutral-500">{header}</p>}
                      <button type="button" onClick={() => open(n)} className={`flex w-full items-start gap-3 border-b border-line px-5 py-4 text-left last:border-b-0 hover:bg-canvas ${n.read ? '' : 'bg-brand-soft/30'}`}>
                        <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${k.tone}`}><Icon className="h-4 w-4" aria-hidden="true" /></span>
                        <span className="min-w-0 flex-1">
                          <span className={`block text-sm ${n.read ? 'text-neutral-800' : 'font-semibold text-ink'}`}>{n.title}</span>
                          <span className="mt-0.5 block text-sm text-neutral-600">{n.body}</span>
                          <span className="mt-1 block text-xs text-neutral-500" title={formatDateTime(n.createdAt)}>{timeAgo(n.createdAt, now)}</span>
                        </span>
                        {!n.read && <span className="mt-2 h-2 w-2 shrink-0 rounded-full bg-brand" aria-label="Unread" />}
                        {n.link && <ChevronRightIcon className="mt-1.5 h-4 w-4 shrink-0 text-muted" aria-hidden="true" />}
                      </button>
                    </div>);

              })}
              </div>
            }
          </div>

          {nextBefore &&
          <button type="button" disabled={busy} onClick={() => load(nextBefore)} className="mt-4 h-10 w-full rounded-lg border border-line bg-white text-sm font-medium hover:bg-canvas disabled:opacity-50">
              {busy ? 'Loading…' : 'Show older'}
            </button>
          }
        </main>
      </div>
    </div>);

}
