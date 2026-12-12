import { Injectable, Logger } from '@nestjs/common';
import { fromWhatsAppId, maskPhone } from '../common/phone';
import { AgentService } from '../agent/agent.service';
import { WhatsAppLoginService } from '../auth/whatsapp-login.service';
import { MessagingService } from '../messaging/messaging.service';

/** The subset of Meta's webhook payload we read. */
export type WhatsAppWebhookPayload = {
  object?: string;
  entry?: {
    changes?: {
      field?: string;
      value?: {
        contacts?: { wa_id?: string; profile?: { name?: string } }[];
        messages?: WhatsAppInboundMessage[];
        statuses?: unknown[];
      };
    }[];
  }[];
};

export type WhatsAppInboundMessage = {
  id: string;
  from: string;
  timestamp?: string;
  type: string;
  text?: { body?: string };
  interactive?: {
    type?: string;
    button_reply?: { id?: string; title?: string };
  };
};

/** What the assistant is told when the customer sends something it can't read. */
const MEDIA: Record<string, string> = {
  image:
    '(The customer sent a photo, which you cannot see. If it may be a payment receipt, check the payment; otherwise ask them to describe it in words.)',
  document:
    '(The customer sent a document, which you cannot open. Ask them to type what they need.)',
  audio:
    '(The customer sent a voice note, which you cannot listen to. Ask them to type their message.)',
  video:
    '(The customer sent a video, which you cannot watch. Ask them to type what they need.)',
  sticker: '(The customer sent a sticker.)',
  location:
    '(The customer shared a map location, which you cannot read. Ask them to type their state, area and street address.)',
};

/**
 * Routes inbound WhatsApp messages. Each provider message id is processed once,
 * so Meta's retries are safe (PRD §7.1). Sign-in messages go to the login flow;
 * everything else goes to the shopping assistant.
 */
@Injectable()
export class WhatsAppInboundService {
  private readonly logger = new Logger(WhatsAppInboundService.name);

  constructor(
    private readonly messaging: MessagingService,
    private readonly login: WhatsAppLoginService,
    private readonly agent: AgentService,
  ) {}

  /**
   * `background`: reply after acknowledging the webhook, so Meta isn't kept waiting
   * on the assistant (it retries slow webhooks). The dev simulator waits instead.
   */
  async process(
    payload: WhatsAppWebhookPayload,
    opts: { background?: boolean } = {},
  ) {
    const background = opts.background ?? false;
    let handled = 0;
    for (const entry of payload.entry ?? []) {
      for (const change of entry.changes ?? []) {
        const value = change.value;
        if (!value?.messages) continue; // delivery statuses etc. are handled later
        const names = new Map(
          (value.contacts ?? []).map((c) => [c.wa_id, c.profile?.name]),
        );
        for (const msg of value.messages) {
          if (await this.handle(msg, names.get(msg.from), background))
            handled += 1;
        }
      }
    }
    return { handled };
  }

  private async handle(
    msg: WhatsAppInboundMessage,
    displayName: string | undefined,
    background: boolean,
  ): Promise<boolean> {
    const phone = fromWhatsAppId(msg.from);
    if (!phone || !msg.id) return false;

    const kind = msg.type === 'interactive' ? 'button_reply' : msg.type;
    const stored = await this.messaging.recordInbound({
      providerMessageId: msg.id,
      phone,
      kind,
      body: msg,
    });
    if (!stored) return false; // duplicate delivery from Meta

    // Sign-in messages are handled first and never reach the assistant.
    try {
      if (msg.type === 'text' && msg.text?.body) {
        if (
          await this.login.handleInboundText(phone, msg.text.body, displayName)
        ) {
          await this.messaging.markInbound(stored.id, 'processed');
          return true;
        }
      } else if (
        msg.type === 'interactive' &&
        msg.interactive?.button_reply?.id
      ) {
        if (
          await this.login.handleButton(phone, msg.interactive.button_reply.id)
        ) {
          await this.messaging.markInbound(stored.id, 'processed');
          return true;
        }
      }
    } catch (e) {
      await this.failed(stored.id, phone, e);
      return false;
    }

    const run = async () => {
      try {
        let done = true;
        const buttonId = msg.interactive?.button_reply?.id;
        if (msg.type === 'text')
          await this.agent.handleText(
            phone,
            (msg.text?.body ?? '').slice(0, 1000),
            displayName,
          );
        else if (msg.type === 'interactive' && buttonId)
          done = await this.agent.handleButton(phone, buttonId, displayName);
        else if (MEDIA[msg.type])
          await this.agent.handleText(phone, MEDIA[msg.type], displayName);
        else done = false;
        await this.messaging.markInbound(
          stored.id,
          done ? 'processed' : 'ignored',
        );
        return done;
      } catch (e) {
        await this.failed(stored.id, phone, e);
        return false;
      }
    };
    if (!background) return run();
    void run();
    return true;
  }

  private async failed(id: string, phone: string, e: unknown) {
    const error = e instanceof Error ? e.message : String(e);
    this.logger.error(
      `Failed to handle message from ${maskPhone(phone)}: ${error}`,
    );
    await this.messaging
      .markInbound(id, 'failed', error.slice(0, 500))
      .catch(() => undefined);
  }
}
