import { ClockIcon } from 'lucide-react';
import type { DeliveryStatus, FulfilmentMethod, FulfilmentStatus, PaymentStatus } from '../../data/merchantOrders';
import { formatRemaining, formatTime } from '../../hooks/useNow';

export type Tone = 'green' | 'amber' | 'red' | 'blue' | 'neutral';

const tones: Record<Tone, string> = {
  green: 'bg-brand-soft text-brand-dark',
  amber: 'bg-amber-50 text-amber-800',
  red: 'bg-red-50 text-red-700',
  blue: 'bg-sky-50 text-sky-800',
  neutral: 'bg-neutral-100 text-neutral-700'
};

export const paymentMeta: Record<PaymentStatus, [string, Tone]> = {
  awaiting_payment: ['Awaiting payment', 'amber'],
  paid: ['Paid', 'green'],
  payment_failed: ['Payment failed', 'red'],
  partially_refunded: ['Partly refunded', 'neutral'],
  refunded: ['Refunded', 'neutral'],
  late_payment_review: ['Late payment review', 'amber']
};

export const fulfilmentMeta: Record<FulfilmentStatus, [string, Tone]> = {
  pending_acceptance: ['Awaiting acceptance', 'amber'],
  accepted: ['Accepted', 'blue'],
  preparing: ['Preparing', 'blue'],
  ready_for_pickup: ['Ready for pickup', 'blue'],
  dispatched: ['Dispatched', 'blue'],
  delivered: ['Delivered', 'green'],
  completed: ['Completed', 'green'],
  rejected: ['Rejected', 'red'],
  cancelled: ['Cancelled', 'neutral'],
  return_requested: ['Return requested', 'amber'],
  returned: ['Returned', 'neutral'],
  disputed: ['Disputed', 'red']
};

const deliveryMeta: Record<DeliveryStatus, [string, Tone]> = {
  not_started: ['Not started', 'neutral'],
  assigned: ['Courier assigned', 'blue'],
  picked_up: ['Picked up', 'blue'],
  in_transit: ['In transit', 'blue'],
  out_for_delivery: ['Out for delivery', 'blue'],
  delivered: ['Delivered', 'green'],
  failed_attempt: ['Failed attempt', 'red'],
  returned_to_sender: ['Returned to you', 'amber'],
  lost: ['Lost', 'red']
};

/** Delivery wording depends on whether the customer collects. */
export function deliveryLabel(status: DeliveryStatus, method: FulfilmentMethod): [string, Tone] {
  if (method === 'pickup') {
    if (status === 'delivered') return ['Collected', 'green'];
    if (status === 'not_started') return ['Customer pickup', 'neutral'];
  }
  return deliveryMeta[status];
}

export function Pill({ label, tone }: {label: string;tone: Tone;}) {
  return (
    <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${tones[tone]}`}>
      {label}
    </span>);

}

export const PaymentPill = ({ status }: {status: PaymentStatus;}) => <Pill label={paymentMeta[status][0]} tone={paymentMeta[status][1]} />;
export const FulfilmentPill = ({ status }: {status: FulfilmentStatus;}) => <Pill label={fulfilmentMeta[status][0]} tone={fulfilmentMeta[status][1]} />;
export function DeliveryPill({ status, method }: {status: DeliveryStatus;method: FulfilmentMethod;}) {
  const [label, tone] = deliveryLabel(status, method);
  return <Pill label={label} tone={tone} />;
}

/** Time left to accept. Turns red in the last hour. */
export function AcceptCountdown({ acceptBy, now, compact }: {acceptBy: string;now: number;compact?: boolean;}) {
  const left = new Date(acceptBy).getTime() - now;
  const urgent = left < 60 * 60_000;
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap text-sm font-medium ${urgent ? 'text-red-700' : 'text-amber-800'}`}>
      <ClockIcon className="h-3.5 w-3.5" aria-hidden="true" />
      {formatRemaining(left)} left
      {!compact && <span className="font-normal text-neutral-600">· accept by {formatTime(acceptBy)}</span>}
    </span>);

}
