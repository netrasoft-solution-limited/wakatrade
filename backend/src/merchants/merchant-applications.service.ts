import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MerchantStatus, Prisma } from '@prisma/client';
import { EmailCodeService } from '../auth/email-code.service';
import type { AuthUser } from '../auth/session.service';
import { hashPassword } from '../common/crypto';
import type { Env } from '../config/env';
import { EmailService } from '../messaging/email.service';
import { MessagingService } from '../messaging/messaging.service';
import { NotificationsService } from '../messaging/notifications.service';
import { PrismaService } from '../prisma/prisma.service';

export type ApplicationInput = {
  businessName: string;
  sells: string;
  state: string;
  city: string;
  businessAddress: string;
  offersPickup: boolean;
  cacNumber?: string;
  ownerName: string;
  email: string;
  emailCode: string;
  password: string;
};

/** "Iya Basira Provisions" → "iya-basira-provisions". */
export function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/&/g, ' and ')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 50) || 'store'
  );
}

/**
 * Merchant registration and verification (PRD §8.1). The applicant is a
 * signed-in user whose phone is already verified; they prove their email with a
 * code, set a staff password, and the store waits for an administrator.
 */
@Injectable()
export class MerchantApplications {
  private readonly logger = new Logger(MerchantApplications.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly emailCodes: EmailCodeService,
    private readonly email: EmailService,
    private readonly messaging: MessagingService,
    private readonly config: ConfigService<Env, true>,
    private readonly notifications: NotificationsService,
  ) {}

  /** A signed-in user applies (kept for accounts that already exist). */
  async apply(user: AuthUser, input: ApplicationInput) {
    const me = await this.prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      include: { memberships: true },
    });
    if (me.memberships.length)
      throw new ConflictException({
        code: 'ALREADY_MERCHANT',
        message: 'You already have a store on WakaTrade.',
      });
    const email = input.email.trim().toLowerCase();
    const taken = await this.prisma.user.findUnique({ where: { email } });
    if (taken && taken.id !== me.id) throw emailInUse();
    await this.emailCodes.verify('verify_email', me.id, email, input.emailCode);
    return this.createStore(me.id, input, email, me.phone);
  }

  /** Step 1 of signing up with just an email: a code proving the address is theirs. */
  async sendSignupCode(address: string, ip: string) {
    const email = address.trim().toLowerCase();
    await this.assertEmailFree(email);
    return this.emailCodes.send(
      'seller_signup',
      signupSubject(email),
      email,
      ip,
    );
  }

  /**
   * Step 2: create the seller's account and store from the emailed code. No
   * phone number is needed; the store starts pending WakaTrade's review.
   * Returns the new user's id so the caller can sign them in.
   */
  async signup(input: ApplicationInput) {
    const email = input.email.trim().toLowerCase();
    await this.emailCodes.verify(
      'seller_signup',
      signupSubject(email),
      email,
      input.emailCode,
    );
    const existing = await this.assertEmailFree(email);
    const userId =
      existing?.id ??
      (
        await this.prisma.user.create({
          data: {
            email,
            name: input.ownerName.trim(),
            emailVerifiedAt: new Date(),
          },
        })
      ).id;
    const store = await this.createStore(
      userId,
      input,
      email,
      existing?.phone ?? null,
    );
    return { userId, store };
  }

  /**
   * An email can start a seller account unless it already signs in somewhere
   * (it has a password, a store, or WakaTrade staff access). A shopper record
   * with that email but no password is taken over: the code proves it's theirs.
   */
  private async assertEmailFree(email: string) {
    const u = await this.prisma.user.findUnique({
      where: { email },
      include: { memberships: true, roles: true },
    });
    if (
      u &&
      (u.passwordHash ||
        u.memberships.length ||
        u.roles.some((r) => r.role === 'ADMIN' || r.role === 'SUPPORT'))
    )
      throw new ConflictException({
        code: 'EMAIL_HAS_ACCOUNT',
        message:
          'That email already has a WakaTrade account. Sign in to Seller Centre instead, or use “Forgot password?”.',
      });
    return u;
  }

  private async createStore(
    userId: string,
    input: ApplicationInput,
    email: string,
    phone: string | null,
  ) {
    const passwordHash = await hashPassword(input.password);
    const base = slugify(input.businessName);
    for (let attempt = 0; attempt < 5; attempt++) {
      const slug =
        attempt === 0
          ? base
          : `${base}-${Math.random().toString(36).slice(2, 6)}`;
      try {
        const merchant = await this.prisma.$transaction(async (tx) => {
          await tx.user.update({
            where: { id: userId },
            data: {
              name: input.ownerName.trim(),
              email,
              emailVerifiedAt: new Date(),
              passwordHash,
            },
          });
          await tx.userRole.createMany({
            data: [{ userId, role: 'MERCHANT' }],
            skipDuplicates: true,
          });
          const m = await tx.merchant.create({
            data: {
              slug,
              name: input.businessName.trim(),
              city: input.city.trim(),
              state: input.state,
              status: 'PENDING_VERIFICATION',
              sells: input.sells.trim(),
              businessAddress: input.businessAddress.trim(),
              pickupAddress: input.offersPickup
                ? input.businessAddress.trim()
                : null,
              cacNumber: input.cacNumber?.trim().toUpperCase() || null,
              contactEmail: email,
              contactPhone: phone,
              submittedAt: new Date(),
              members: { create: [{ userId, role: 'OWNER' }] },
            },
          });
          await tx.auditLog.create({
            data: {
              actorId: userId,
              actorRole: 'MERCHANT',
              action: 'merchant.applied',
              targetType: 'Merchant',
              targetId: m.id,
              data: { name: m.name, slug: m.slug },
            },
          });
          return m;
        });

        await this.email
          .send({
            to: email,
            subject: 'Welcome to WakaTrade — your store is being reviewed',
            kind: 'merchant_applied',
            text: `Hi ${input.ownerName.trim().split(' ')[0]},\n\nThanks for signing up to sell on WakaTrade. Our team will review “${merchant.name}”, usually within 2 working days, and email you when it’s approved.\n\nMeanwhile you can add your products as drafts, set your delivery fees and add your payout bank account in Seller Centre:\n${this.config.get('WEB_URL', { infer: true })}/staff/login`,
          })
          .catch(() => undefined);
        return this.view(merchant.id);
      } catch (e) {
        if (
          e instanceof Prisma.PrismaClientKnownRequestError &&
          e.code === 'P2002' &&
          JSON.stringify(e.meta?.target ?? '').includes('slug')
        )
          continue; // name already used by another store: try a suffix
        throw e;
      }
    }
    throw new ConflictException(
      'Could not create the store. Please try again.',
    );
  }

  /** The signed-in merchant's own application(s). */
  async mine(user: AuthUser) {
    const memberships = await this.prisma.merchantMember.findMany({
      where: { userId: user.id },
      select: { merchantId: true },
    });
    return Promise.all(memberships.map((m) => this.view(m.merchantId)));
  }

  /* ---------- Administrators ---------- */

  async list(status?: MerchantStatus) {
    const rows = await this.prisma.merchant.findMany({
      where: status ? { status } : {},
      orderBy:
        status === 'PENDING_VERIFICATION'
          ? { submittedAt: 'asc' }
          : { createdAt: 'desc' },
      take: 200,
      include: {
        members: {
          where: { role: 'OWNER' },
          include: { user: { select: { name: true } } },
        },
        _count: { select: { products: true } },
      },
    });
    const counts = await this.prisma.merchant.groupBy({
      by: ['status'],
      _count: true,
    });
    return {
      counts: Object.fromEntries(counts.map((c) => [c.status, c._count])),
      items: rows.map((m) => ({
        id: m.id,
        slug: m.slug,
        name: m.name,
        city: m.city,
        state: m.state,
        status: m.status,
        sells: m.sells,
        owner: m.members[0]?.user.name ?? null,
        products: m._count.products,
        submittedAt: m.submittedAt,
        reviewedAt: m.reviewedAt,
      })),
    };
  }

  async view(id: string) {
    const m = await this.prisma.merchant.findUnique({
      where: { id },
      include: {
        members: {
          include: {
            user: {
              select: {
                id: true,
                name: true,
                phone: true,
                email: true,
                emailVerifiedAt: true,
                phoneVerifiedAt: true,
              },
            },
          },
        },
        _count: { select: { products: true } },
      },
    });
    if (!m) throw new NotFoundException('Store not found');
    const reviewer = m.reviewedById
      ? await this.prisma.user.findUnique({
          where: { id: m.reviewedById },
          select: { name: true },
        })
      : null;
    return {
      id: m.id,
      slug: m.slug,
      name: m.name,
      status: m.status,
      suspendedAt: m.suspendedAt,
      suspensionReason: m.suspensionReason,
      sells: m.sells,
      city: m.city,
      state: m.state,
      businessAddress: m.businessAddress,
      pickupAddress: m.pickupAddress,
      cacNumber: m.cacNumber,
      contactEmail: m.contactEmail,
      contactPhone: m.contactPhone,
      submittedAt: m.submittedAt,
      reviewedAt: m.reviewedAt,
      reviewedBy: reviewer?.name ?? null,
      reviewNote: m.reviewNote,
      products: m._count.products,
      team: m.members.map((x) => ({
        name: x.user.name,
        role: x.role,
        phone: x.user.phone,
        email: x.user.email,
        phoneVerified: !!x.user.phoneVerifiedAt,
        emailVerified: !!x.user.emailVerifiedAt,
      })),
    };
  }

  async decide(
    admin: AuthUser,
    id: string,
    decision: 'approve' | 'reject',
    note?: string,
  ) {
    const to: MerchantStatus = decision === 'approve' ? 'APPROVED' : 'REJECTED';
    const done = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.merchant.updateMany({
        where: { id, status: 'PENDING_VERIFICATION' },
        data: {
          status: to,
          verifiedAt: decision === 'approve' ? new Date() : null,
          reviewedAt: new Date(),
          reviewedById: admin.id,
          reviewNote: note?.trim() || null,
        },
      });
      if (!count) return false;
      await tx.auditLog.create({
        data: {
          actorId: admin.id,
          actorRole: 'ADMIN',
          action:
            decision === 'approve' ? 'merchant.approved' : 'merchant.rejected',
          targetType: 'Merchant',
          targetId: id,
          data: note ? { note } : undefined,
        },
      });
      return true;
    });
    if (!done) {
      const exists = await this.prisma.merchant.findUnique({ where: { id } });
      if (!exists) throw new NotFoundException('Store not found');
      throw new ConflictException({
        code: 'ALREADY_DECIDED',
        message: `This application was already ${exists.status === 'APPROVED' ? 'approved' : exists.status.toLowerCase().replace('_', ' ')}.`,
      });
    }
    const view = await this.view(id);
    await this.notify(view, decision, note);
    return view;
  }

  /**
   * Suspends an approved store: its listings leave the shop and it gets no new
   * orders; orders already paid stay with it to fulfil. Owners are told why.
   */
  async suspend(admin: AuthUser, id: string, reason: string) {
    return this.setSuspended(admin, id, true, reason);
  }

  async reinstate(admin: AuthUser, id: string, note: string) {
    return this.setSuspended(admin, id, false, note);
  }

  private async setSuspended(
    admin: AuthUser,
    id: string,
    suspend: boolean,
    text: string,
  ) {
    const done = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.merchant.updateMany({
        where: { id, status: suspend ? 'APPROVED' : 'SUSPENDED' },
        data: suspend
          ? {
              status: 'SUSPENDED',
              suspendedAt: new Date(),
              suspensionReason: text,
            }
          : { status: 'APPROVED', suspendedAt: null, suspensionReason: null },
      });
      if (!count) return false;
      await tx.auditLog.create({
        data: {
          actorId: admin.id,
          actorRole: 'ADMIN',
          action: suspend ? 'merchant.suspended' : 'merchant.reinstated',
          targetType: 'Merchant',
          targetId: id,
          data: { note: text },
        },
      });
      return true;
    });
    if (!done) {
      const exists = await this.prisma.merchant.findUnique({ where: { id } });
      if (!exists) throw new NotFoundException('Store not found');
      throw new ConflictException({
        code: 'WRONG_STATUS',
        message: suspend
          ? 'Only approved stores can be suspended.'
          : 'This store isn’t suspended.',
      });
    }
    const m = await this.view(id);
    const web = this.config.get('WEB_URL', { infer: true });
    await this.notifications.toStore(m.id, {
      kind: suspend ? 'store_suspended' : 'store_reinstated',
      title: suspend ? `${m.name} is suspended` : `${m.name} is selling again`,
      body: suspend
        ? `Reason: ${text}\n\nYour listings are hidden and you won’t get new orders. Please still fulfil orders already paid for. Contact WakaTrade support from Help to resolve this.`
        : `Your listings are back in the shop.${text ? ` Note from WakaTrade: ${text}` : ''}`,
      link: suspend ? '/merchant/help' : '/merchant/overview',
    });
    const message = suspend
      ? `WakaTrade has suspended “${m.name}”.\n\nReason: ${text}\n\nYour listings are hidden and you won’t receive new orders until this is resolved. Please still fulfil any orders already paid for. Open Help in the Seller Centre to contact us:\n${web}/merchant/help`
      : `“${m.name}” is selling on WakaTrade again. ✅ Your listings are back in the shop.${text ? `\n\nNote from our team: ${text}` : ''}`;
    for (const member of m.team.filter((t) => t.role === 'OWNER')) {
      if (member.email)
        await this.email
          .send({
            to: member.email,
            subject: suspend
              ? 'Your WakaTrade store has been suspended'
              : 'Your WakaTrade store is selling again',
            kind: suspend ? 'merchant_suspended' : 'merchant_reinstated',
            text: `Hi ${member.name.split(' ')[0]},\n\n${message}`,
          })
          .catch((e) =>
            this.logger.warn(`Suspension email not sent: ${String(e)}`),
          );
      if (member.phone)
        await this.messaging
          .sendWhatsApp(member.phone, { kind: 'text', text: message })
          .catch((e) =>
            this.logger.warn(`Suspension WhatsApp not sent: ${String(e)}`),
          );
    }
    return m;
  }

  /** Best effort: the decision is already saved. */
  private async notify(
    m: Awaited<ReturnType<MerchantApplications['view']>>,
    decision: 'approve' | 'reject',
    note?: string,
  ) {
    await this.notifications.toStore(m.id, {
      kind: decision === 'approve' ? 'store_approved' : 'store_rejected',
      title:
        decision === 'approve'
          ? `${m.name} is approved — you can start selling`
          : `${m.name} wasn’t approved yet`,
      body:
        decision === 'approve'
          ? `Submit your listings for review to go live.${note ? ` Note from WakaTrade: ${note}` : ''}`
          : `Reason: ${note}`,
      link: decision === 'approve' ? '/merchant/products' : '/sell',
    });
    const web = this.config.get('WEB_URL', { infer: true });
    const text =
      decision === 'approve'
        ? `Good news — “${m.name}” is approved on WakaTrade. ✅\n\nYou can now submit your listings for review and start selling:\n${web}/staff/login${note ? `\n\nNote from our team: ${note}` : ''}`
        : `We couldn’t approve “${m.name}” on WakaTrade yet.\n\nReason: ${note}\n\nReply to this email if you have questions or can send what’s missing.`;
    for (const member of m.team.filter((t) => t.role === 'OWNER')) {
      if (member.email)
        await this.email
          .send({
            to: member.email,
            subject:
              decision === 'approve'
                ? 'Your WakaTrade store is approved'
                : 'About your WakaTrade store application',
            kind:
              decision === 'approve'
                ? 'merchant_approved'
                : 'merchant_rejected',
            text: `Hi ${member.name.split(' ')[0]},\n\n${text}`,
          })
          .catch((e) =>
            this.logger.warn(`Approval email not sent: ${String(e)}`),
          );
      if (member.phone)
        await this.messaging
          .sendWhatsApp(member.phone, { kind: 'text', text })
          .catch((e) =>
            this.logger.warn(`Approval WhatsApp not sent: ${String(e)}`),
          );
    }
  }
}

const signupSubject = (email: string) => `signup:${email}`;
const emailInUse = () =>
  new ConflictException({
    code: 'EMAIL_IN_USE',
    message: 'That email is already used by another WakaTrade account.',
  });
