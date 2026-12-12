import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { BellIcon, MailIcon } from 'lucide-react';
import { kindOf, type AppNotification, type NotificationFeed } from '../../data/notifications';
import { timeAgo, useNow } from '../../hooks/useNow';
import { api } from '../../lib/api';

const POLL_MS = 60_000;

/** Seller Centre bell: live unread count, the latest few, and a link to all. */
export function NotificationBell() {
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<AppNotification[] | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const location = useLocation();
  const now = useNow(60_000);

  const refreshCount = useCallback(() => {
    api<{unread: number;}>('/merchant/notifications/unread-count').
    then((r) => setUnread(r.unread)).
    catch(() => undefined);
  }, []);

  // On load, on every page change, and every minute.
  useEffect(() => {
    refreshCount();
    const t = setInterval(refreshCount, POLL_MS);
    return () => clearInterval(t);
  }, [refreshCount, location.pathname]);

  useEffect(() => {
    if (!open) return;
    api<NotificationFeed>('/merchant/notifications').
    then((f) => {setItems(f.items.slice(0, 8));setUnread(f.unread);}).
    catch(() => setItems([]));
    const onDown = (e: MouseEvent) => {if (!ref.current?.contains(e.target as Node)) setOpen(false);};
    const onKey = (e: KeyboardEvent) => {if (e.key === 'Escape') setOpen(false);};
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {document.removeEventListener('mousedown', onDown);document.removeEventListener('keydown', onKey);};
  }, [open]);

  const openItem = (n: AppNotification) => {
    if (!n.read) void api(`/merchant/notifications/${n.id}/read`, { method: 'POST' }).then(refreshCount);
    setOpen(false);
    if (n.link) navigate(n.link);
  };

  const markAll = () => {
    void api('/merchant/notifications/read-all', { method: 'POST' }).then(() => {
      setUnread(0);
      setItems((xs) => xs?.map((x) => ({ ...x, read: true })) ?? null);
    });
  };

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((o) => !o)}
        className="relative flex h-10 w-10 items-center justify-center rounded-xl border border-line text-ink transition-colors duration-150 hover:bg-canvas focus:outline-none focus-visible:ring-2 focus-visible:ring-brand">

        <BellIcon className="h-4 w-4" />
        {unread > 0 &&
        <span className="absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-semibold text-white" aria-hidden="true">
            {unread > 99 ? '99+' : unread}
          </span>
        }
      </button>

      {open &&
      <div role="dialog" aria-label="Notifications" className="absolute right-0 top-12 z-40 w-[min(380px,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-line bg-white shadow-xl">
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <p className="text-sm font-semibold">Notifications</p>
            {unread > 0 && <button type="button" onClick={markAll} className="text-xs font-medium text-brand-dark hover:underline">Mark all read</button>}
          </div>
          {items === null ?
        <p className="px-4 py-8 text-center text-sm text-neutral-600">Loading…</p> :
        items.length === 0 ?
        <p className="px-4 py-8 text-center text-sm text-neutral-600">Nothing yet. New orders and alerts appear here.</p> :

        <ul className="max-h-[420px] divide-y divide-line overflow-y-auto">
              {items.map((n) => {
            const k = kindOf(n.kind);
            const Icon = k.icon;
            return (
              <li key={n.id}>
                    <button type="button" onClick={() => openItem(n)} className={`flex w-full gap-3 px-4 py-3 text-left hover:bg-canvas ${n.read ? '' : 'bg-brand-soft/40'}`}>
                      <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${k.tone}`}><Icon className="h-4 w-4" aria-hidden="true" /></span>
                      <span className="min-w-0 flex-1">
                        <span className={`block text-sm ${n.read ? 'text-neutral-700' : 'font-semibold text-ink'}`}>{n.title}</span>
                        <span className="mt-0.5 block text-xs text-neutral-500">{timeAgo(n.createdAt, now)}</span>
                      </span>
                      {!n.read && <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-brand" aria-label="Unread" />}
                    </button>
                  </li>);

          })}
            </ul>
        }
          <Link to="/merchant/notifications" onClick={() => setOpen(false)} className="block border-t border-line px-4 py-3 text-center text-sm font-medium text-brand-dark hover:bg-canvas">
            See all notifications
          </Link>
        </div>
      }
    </div>);

}

/** Header envelope: opens Messages, with the number of unread customer messages. */
export function MessagesLink() {
  const [unread, setUnread] = useState(0);
  const location = useLocation();
  useEffect(() => {
    const load = () =>
    void api<{unread: number;}>('/merchant/messages/unread-count').then((r) => setUnread(r.unread)).catch(() => undefined);
    load();
    const t = setInterval(load, POLL_MS);
    return () => clearInterval(t);
  }, [location.pathname, location.search]);
  return (
    <Link
      to="/merchant/messages"
      aria-label={unread ? `Messages, ${unread} unread` : 'Messages'}
      className="relative flex h-10 w-10 items-center justify-center rounded-xl border border-line text-ink transition-colors duration-150 hover:bg-canvas focus:outline-none focus-visible:ring-2 focus-visible:ring-brand">

      <MailIcon className="h-4 w-4" />
      {unread > 0 &&
      <span className="absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-brand px-1 text-[10px] font-semibold text-white" aria-hidden="true">
          {unread > 99 ? '99+' : unread}
        </span>
      }
    </Link>);

}
