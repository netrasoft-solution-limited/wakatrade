import { useEffect, useRef, useState } from 'react';
import { DEV_TOOLS } from '../../lib/devTools';
import { CheckCircle2Icon, FlaskConicalIcon, Loader2Icon, MessageCircleIcon } from 'lucide-react';
import { api, errorMessage } from '../../lib/api';
import { useAuth, type User } from '../../state/AuthStore';

type Attempt = {attemptId: string;token: string;message: string;whatsappUrl: string;expiresAt: string;};
type Status = {
  status: 'pending' | 'awaiting_confirmation' | 'confirmed' | 'denied' | 'expired';
  phoneMasked?: string;
  user?: User;
};

const POLL_MS = 2000;
const btnPrimary = 'inline-flex h-11 items-center justify-center gap-2 rounded-sm bg-[#128C4B] px-5 text-sm font-semibold text-white hover:bg-[#0e733d] disabled:opacity-60';
const btnSecondary = 'inline-flex h-10 items-center justify-center rounded-sm border border-neutral-300 px-4 text-sm font-medium hover:bg-neutral-50 disabled:opacity-60';
const input = 'h-11 w-full rounded-sm border border-neutral-300 bg-white px-3 text-sm focus:border-market-ink focus:outline-none focus:ring-2 focus:ring-market-amber/40';

/**
 * Customer sign-in (PRD §6.2). "Continue with WhatsApp" opens a chat with a
 * one-time code; WhatsApp tells us the number, and the customer taps Yes to
 * confirm. An SMS code is the fallback. No passwords.
 */
export function CustomerSignIn({ intro }: {intro?: string;}) {
  const [mode, setMode] = useState<'whatsapp' | 'sms'>('whatsapp');
  return (
    <div>
      {intro && <p className="text-sm text-neutral-700">{intro}</p>}
      <div className="mt-4">
        {mode === 'whatsapp' ? <WhatsAppSignIn /> : <SmsSignIn />}
      </div>
      <button
        type="button"
        onClick={() => setMode(mode === 'whatsapp' ? 'sms' : 'whatsapp')}
        className="mt-4 text-sm text-neutral-600 underline underline-offset-2 hover:text-market-ink">

        {mode === 'whatsapp' ? 'No WhatsApp? Get a code by SMS instead' : 'Use WhatsApp instead'}
      </button>
    </div>);

}

function WhatsAppSignIn() {
  const auth = useAuth();
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const stopped = useRef(false);

  useEffect(() => () => {
    stopped.current = true;
  }, []);

  // Poll until the customer confirms in WhatsApp; the session cookie is set on that response.
  useEffect(() => {
    if (!attempt) return;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const s = await api<Status>(`/auth/whatsapp/${attempt.attemptId}`);
        if (stopped.current) return;
        setStatus(s);
        if (s.status === 'confirmed' && s.user) {
          auth.signedIn(s.user);
          return;
        }
        if (s.status === 'denied' || s.status === 'expired') return;
      } catch {
        /* keep polling through brief network trouble */
      }
      timer = setTimeout(() => void tick(), POLL_MS);
    };
    void tick();
    return () => clearTimeout(timer);
  }, [attempt]); // eslint-disable-line react-hooks/exhaustive-deps

  const start = async () => {
    setBusy(true);
    setError('');
    setStatus(null);
    try {
      const a = await api<Attempt>('/auth/whatsapp', { method: 'POST', body: {} });
      setAttempt(a);
      window.open(a.whatsappUrl, '_blank', 'noopener');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const ended = status?.status === 'denied' || status?.status === 'expired';

  if (!attempt || ended) {
    return (
      <div>
        {ended &&
        <p className="mb-3 rounded-sm bg-amber-50 px-3 py-2.5 text-sm text-amber-950">
            {status?.status === 'denied' ? 'Sign-in was cancelled in WhatsApp.' : 'That sign-in link expired.'} Start again when you’re ready.
          </p>
        }
        <button type="button" onClick={() => void start()} disabled={busy} className={btnPrimary}>
          {busy ? <Loader2Icon className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <MessageCircleIcon className="h-4 w-4" aria-hidden="true" />}
          Continue with WhatsApp
        </button>
        <p className="mt-2 text-xs text-neutral-500">We’ll open WhatsApp with a message to send. That’s how we know your number; no password needed.</p>
        {error && <p className="mt-2 text-sm text-red-700">{error}</p>}
      </div>);

  }

  return (
    <div className="rounded-sm border border-neutral-200 p-4" aria-live="polite">
      {status?.status === 'awaiting_confirmation' ?
      <p className="flex items-start gap-2 text-sm">
          <CheckCircle2Icon className="mt-0.5 h-4 w-4 shrink-0 text-green-700" aria-hidden="true" />
          <span>
            Message received from <span className="font-medium">{status.phoneMasked}</span>. Tap <span className="font-medium">Yes, sign me in</span> in WhatsApp to finish.
          </span>
        </p> :

      <>
          <p className="text-sm">
            In WhatsApp, send the message that’s already typed for you. Then come back here; this page updates by itself.
          </p>
          <a href={attempt.whatsappUrl} target="_blank" rel="noopener noreferrer" className={`${btnPrimary} mt-3`}>
            <MessageCircleIcon className="h-4 w-4" aria-hidden="true" />
            Open WhatsApp
          </a>
          <p className="mt-2 text-xs text-neutral-500">
            Your code: <span className="font-mono">{attempt.token}</span>
          </p>
        </>
      }
      <p className="mt-3 flex items-center gap-2 text-xs text-neutral-500">
        <Loader2Icon className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
        Waiting for WhatsApp…
      </p>
      {DEV_TOOLS && <WhatsAppSimulator attempt={attempt} awaiting={status?.status === 'awaiting_confirmation'} />}
    </div>);

}

/** Development only: stands in for the customer's phone (backend /dev/whatsapp endpoints). */
function WhatsAppSimulator({ attempt, awaiting }: {attempt: Attempt;awaiting: boolean;}) {
  const [phone, setPhone] = useState('0803 555 0142');
  const [error, setError] = useState('');
  const send = (body: object) =>
  api('/dev/whatsapp/inbound', { method: 'POST', body: { from: phone, ...body } }).catch((e) => setError(errorMessage(e)));

  return (
    <div className="mt-4 rounded-sm border-2 border-dashed border-neutral-300 bg-neutral-50 p-3 text-sm">
      <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-neutral-500">
        <FlaskConicalIcon className="h-3.5 w-3.5" aria-hidden="true" />
        Development · simulated WhatsApp
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <label className="sr-only" htmlFor="sim-phone">Simulated phone number</label>
        <input id="sim-phone" value={phone} onChange={(e) => setPhone(e.target.value)} className="h-9 w-40 rounded-sm border border-neutral-300 px-2" />
        {!awaiting ?
        <button type="button" className={btnSecondary} onClick={() => void send({ text: attempt.message })}>
            Send the message
          </button> :

        <button type="button" className={btnSecondary} onClick={() => void send({ buttonId: `login:yes:${attempt.attemptId}` })}>
            Tap “Yes”
          </button>
        }
      </div>
      {error && <p className="mt-2 text-red-700">{error}</p>}
    </div>);

}

function SmsSignIn() {
  const auth = useAuth();
  const [phone, setPhone] = useState('');
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const go = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const devCode = () =>
  go(async () => {
    const msgs = await api<{body: {text?: string;};}[]>(`/dev/whatsapp/messages?phone=${encodeURIComponent(phone)}`);
    const found = msgs.map((m) => m.body.text ?? '').join(' ').match(/\b\d{6}\b/);
    if (found) setCode(found[0]);
  });

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void go(async () => {
          if (!sent) {
            await api('/auth/sms', { method: 'POST', body: { phone } });
            setSent(true);
          } else {
            const r = await api<{user: User;}>('/auth/sms/verify', { method: 'POST', body: { phone, code: code.trim() } });
            auth.signedIn(r.user);
          }
        });
      }}
      className="flex flex-col gap-3">

      <div>
        <label htmlFor="sms-phone" className="block text-sm font-medium">Mobile number</label>
        <input
          id="sms-phone"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          placeholder="0803 555 0142"
          value={phone}
          disabled={sent}
          onChange={(e) => setPhone(e.target.value)}
          className={`${input} mt-1.5`} />

      </div>
      {sent &&
      <div>
          <label htmlFor="sms-code" className="block text-sm font-medium">6-digit code</label>
          <input
          id="sms-code"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
          className={`${input} mt-1.5 max-w-[160px] tracking-widest`} />

          <p className="mt-1 text-xs text-neutral-500">
            Sent to {phone}.{' '}
            <button type="button" className="underline" onClick={() => {setSent(false);setCode('');}}>Change number</button>
            {DEV_TOOLS &&
          <>
                {' · '}
                <button type="button" className="underline" onClick={() => void devCode()}>Fill code (development)</button>
              </>
          }
          </p>
        </div>
      }
      {error && <p className="text-sm text-red-700">{error}</p>}
      <button type="submit" disabled={busy || (!sent ? phone.trim().length < 10 : code.length !== 6)} className={`${btnSecondary} w-fit`}>
        {sent ? 'Sign in' : 'Send code'}
      </button>
    </form>);

}
