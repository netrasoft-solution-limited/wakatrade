import { Injectable, Logger } from '@nestjs/common';
import type Anthropic from '@anthropic-ai/sdk';
import type { Prisma } from '@prisma/client';
import { UsersService } from '../auth/users.service';
import { CartService } from '../cart/cart.service';
import { randomToken } from '../common/crypto';
import { maskPhone } from '../common/phone';
import { RateLimiter } from '../common/rate-limit';
import {
  MessagingService,
  type OutboundWhatsApp,
} from '../messaging/messaging.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import {
  CANCEL_PREFIX,
  CheckoutConfirmation,
  CONFIRM_PREFIX,
} from './checkout-confirmation.service';
import { ClaudeBrain } from './claude-brain';
import { HandoverService } from './handover.service';
import {
  REPLY_PREFIX,
  StoreMessagesService,
} from '../messages/store-messages.service';
import { MenuBrain } from './menu-brain';
import type { Shopper } from './shopping-tools';

/** A quiet gap after which a new conversation starts (history is never trimmed). */
const NEW_CONVERSATION_AFTER_MS = 12 * 3600_000;
const MAX_HISTORY_MESSAGES = 160;
const MAX_HISTORY_BYTES = 600_000;
/** Per number: enough for brisk shopping, low enough to cap model cost and abuse. */
const MESSAGES_PER_WINDOW = 30;
const WINDOW_S = 600;
const WHATSAPP_TEXT_LIMIT = 4000;

const notesKey = (userId: string) => `agent:notes:${userId}`;
const lockKey = (phone: string) => `agent:lock:${phone}`;
const RELEASE =
  "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end";

/**
 * The WhatsApp shopping assistant (PRD §7.2–7.6). One customer message is handled
 * at a time per number; the reply comes from Claude with the shopping tools, or
 * from the keyword menu when Claude isn't configured or doesn't answer.
 */
@Injectable()
export class AgentService {
  private readonly logger = new Logger(AgentService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly users: UsersService,
    private readonly carts: CartService,
    private readonly messaging: MessagingService,
    private readonly limiter: RateLimiter,
    private readonly claude: ClaudeBrain,
    private readonly menu: MenuBrain,
    private readonly confirmation: CheckoutConfirmation,
    private readonly handovers: HandoverService,
    private readonly storeMessages: StoreMessagesService,
  ) {}

  /** A customer's text (or a description of media we can't read). */
  async handleText(phone: string, text: string, displayName?: string) {
    if (await this.blocked(phone)) return;
    await this.withLock(phone, async () => {
      // Replying to a store (after tapping Reply): this message goes to the store.
      const relayed = await this.storeMessages
        .takeRelay(phone, text)
        .catch((e: unknown) => {
          this.logger.warn(`Store reply not relayed: ${String(e)}`);
          return { failed: true as const };
        });
      if (relayed) {
        await this.send(phone, {
          kind: 'text',
          text:
            'failed' in relayed
              ? 'Sorry, that message couldn’t be sent to the store. Please try again.'
              : relayed.cancelled
                ? `Okay, nothing was sent to ${relayed.store}.`
                : `Sent to ${relayed.store} ✅ Their reply will come here.`,
        });
        return;
      }
      if (await this.handovers.openFor(phone)) return; // a person owns this chat (PRD §7.5)
      if (!(await this.allowed(phone))) return;
      await this.respond(phone, text, displayName);
    });
  }

  /** Returns false if the button isn't the assistant's. */
  async handleButton(
    phone: string,
    buttonId: string,
    displayName?: string,
  ): Promise<boolean> {
    if (await this.blocked(phone)) return true;
    if (buttonId.startsWith(REPLY_PREFIX)) {
      const r = await this.storeMessages.startRelay(
        phone,
        buttonId.slice(REPLY_PREFIX.length),
      );
      await this.send(phone, {
        kind: 'text',
        text: r
          ? `Type your message to *${r.store}* about order ${r.ref}. (Send *cancel* to stop.)`
          : 'That conversation isn’t available any more.',
      });
      return true;
    }
    if (
      buttonId.startsWith(CONFIRM_PREFIX) ||
      buttonId.startsWith(CANCEL_PREFIX)
    ) {
      await this.withLock(phone, async () => {
        // The customer's own explicit action, so it is honoured even during a handover.
        const note = await this.confirmation.handleButton(phone, buttonId);
        const user = await this.prisma.user.findUnique({
          where: { phone },
          select: { id: true },
        });
        if (note && user) await this.addNote(user.id, note);
      });
      return true;
    }
    const menuText = MenuBrain.buttonText(buttonId);
    if (menuText === null) return false;
    const asText = this.claude.available
      ? ({
          search: 'I want to search for a product',
          cart: 'Show my cart',
          orders: 'Show my orders',
          menu: 'Hi',
        }[menuText] ?? 'Hi')
      : menuText;
    await this.handleText(phone, asText, displayName);
    return true;
  }

  private async respond(phone: string, text: string, displayName?: string) {
    const user = await this.users.customerForVerifiedPhone(phone, displayName);
    const { cartId } = await this.carts.resolve(
      { userId: user.id, guestToken: null },
      true,
    );
    const shopper: Shopper = {
      userId: user.id,
      phone,
      name: user.name,
      cartId: cartId!,
      conversationId: null,
      outbox: [],
    };

    let replies: OutboundWhatsApp[];
    if (this.claude.available) {
      replies = await this.claudeTurn(shopper, text);
    } else {
      replies = await this.menu.reply(shopper, text);
    }
    for (const r of [...replies, ...shopper.outbox]) await this.send(phone, r);
  }

  private async claudeTurn(
    shopper: Shopper,
    text: string,
  ): Promise<OutboundWhatsApp[]> {
    const conv = await this.conversation(shopper.phone, shopper.userId);
    shopper.conversationId = conv.id;
    const history =
      conv.messages as unknown as Anthropic.Beta.BetaMessageParam[];

    const notes = await this.takeNotes(shopper.userId);
    if (!history.length)
      notes.unshift(
        `New conversation. The customer's name on WakaTrade is "${shopper.name}" (their WhatsApp number is verified, so they are signed in and share one cart with the website). Now in Lagos: ${new Date().toLocaleString('en-NG', { timeZone: 'Africa/Lagos', dateStyle: 'full', timeStyle: 'short' })}.`,
      );
    const incoming: Anthropic.Beta.BetaMessageParam[] = [
      { role: 'user', content: text },
    ];
    if (notes.length)
      incoming.push({
        role: 'system',
        content: `System notes from WakaTrade:\n- ${notes.join('\n- ')}`,
      });

    const turn = await this.claude.turn(history, incoming, shopper);
    let replies: OutboundWhatsApp[] = turn.replies.map((t) => ({
      kind: 'text',
      text: t,
    }));
    if (turn.failed) {
      // Claude didn't answer: the keyword menu still works (PRD §7.3).
      replies = await this.menu.reply(shopper, text).catch(() => [
        {
          kind: 'text' as const,
          text: 'Sorry, I’m having trouble right now. Please try again in a few minutes, or reply *human* to reach a person.',
        },
      ]);
      const said = replies.map((r) => r.text).join('\n\n') || '(no reply)';
      turn.appended.push({
        role: 'assistant',
        content: [{ type: 'text', text: said }],
      });
    }

    await this.prisma.agentConversation.update({
      where: { id: conv.id },
      data: {
        messages: [
          ...history,
          ...turn.appended,
        ] as unknown as Prisma.InputJsonValue,
        turns: { increment: 1 },
        inputTokens: { increment: turn.inputTokens },
        outputTokens: { increment: turn.outputTokens },
        lastMessageAt: new Date(),
      },
    });
    return replies;
  }

  /** The open conversation for this number, or a new one after a quiet gap or when it is long. */
  private async conversation(phone: string, userId: string) {
    const current = await this.prisma.agentConversation.findFirst({
      where: { phone, closedAt: null },
      orderBy: { lastMessageAt: 'desc' },
    });
    if (current) {
      const msgs = current.messages as unknown[];
      const stale =
        Date.now() - current.lastMessageAt.getTime() >
          NEW_CONVERSATION_AFTER_MS ||
        current.userId !== userId ||
        msgs.length > MAX_HISTORY_MESSAGES ||
        JSON.stringify(msgs).length > MAX_HISTORY_BYTES;
      if (!stale) return current;
      await this.prisma.agentConversation.update({
        where: { id: current.id },
        data: { closedAt: new Date() },
      });
    }
    return this.prisma.agentConversation.create({ data: { phone, userId } });
  }

  private async send(phone: string, message: OutboundWhatsApp) {
    const text =
      message.text.length > WHATSAPP_TEXT_LIMIT
        ? `${message.text.slice(0, WHATSAPP_TEXT_LIMIT - 1)}…`
        : message.text;
    await this.messaging.sendWhatsApp(phone, { ...message, text });
  }

  /**
   * A number whose account WakaTrade has blocked gets no shopping, ordering or
   * relaying: just a notice, at most once a day.
   */
  private async blocked(phone: string) {
    const user = await this.prisma.user.findUnique({
      where: { phone },
      select: { blockedAt: true },
    });
    if (!user?.blockedAt) return false;
    const first = await this.redis.client.set(
      `agent:blocked-notice:${phone}`,
      '1',
      'EX',
      24 * 3600,
      'NX',
    );
    if (first)
      await this.send(phone, {
        kind: 'text',
        text: 'Your WakaTrade account has been restricted, so we can’t take orders on this number. If you think this is a mistake, email admin@netrasoft.co.',
      });
    return true;
  }

  private async allowed(phone: string) {
    try {
      await this.limiter.hit(
        `agent:msg:${phone}`,
        MESSAGES_PER_WINDOW,
        WINDOW_S,
      );
      return true;
    } catch {
      // Say so once per window, then stay quiet.
      if (
        await this.redis.client.set(
          `agent:rl-notice:${phone}`,
          '1',
          'EX',
          WINDOW_S,
          'NX',
        )
      )
        await this.send(phone, {
          kind: 'text',
          text: 'You’re sending messages faster than I can keep up. Please wait a few minutes and try again.',
        });
      this.logger.warn(`Assistant rate limit reached for ${maskPhone(phone)}`);
      return false;
    }
  }

  /** Something the server did between messages (e.g. an order was placed), for the next turn. */
  private async addNote(userId: string, note: string) {
    await this.redis.client
      .multi()
      .rpush(notesKey(userId), note)
      .ltrim(notesKey(userId), -10, -1)
      .expire(notesKey(userId), 2 * 86400)
      .exec();
  }

  private async takeNotes(userId: string): Promise<string[]> {
    const res = await this.redis.client
      .multi()
      .lrange(notesKey(userId), 0, -1)
      .del(notesKey(userId))
      .exec();
    return (res?.[0]?.[1] as string[] | undefined) ?? [];
  }

  /** One message at a time per number, so replies stay in order and the history stays valid. */
  private async withLock(phone: string, fn: () => Promise<void>) {
    const token = randomToken(8);
    const deadline = Date.now() + 60_000;
    while (
      !(await this.redis.client.set(lockKey(phone), token, 'PX', 120_000, 'NX'))
    ) {
      if (Date.now() > deadline)
        throw new Error('Assistant busy for this number');
      await new Promise((r) => setTimeout(r, 200));
    }
    try {
      await fn();
    } finally {
      await this.redis.client.eval(RELEASE, 1, lockKey(phone), token);
    }
  }
}
