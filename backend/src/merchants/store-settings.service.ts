import {
  BadRequestException,
  ConflictException,
  GoneException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SessionService, type AuthUser } from '../auth/session.service';
import { membershipFor, requireOwner, storeFor } from '../auth/store-access';
import {
  DUMMY_PASSWORD_HASH,
  hashPassword,
  randomToken,
  sha256,
  verifyPassword,
} from '../common/crypto';
import { kobo } from '../common/money';
import { NIGERIAN_STATES } from '../common/nigeria';
import { normaliseNgMobile } from '../common/phone';
import { RateLimiter } from '../common/rate-limit';
import type { Env } from '../config/env';
import { EmailService } from '../messaging/email.service';
import { MessagingService } from '../messaging/messaging.service';
import { NotificationsService } from '../messaging/notifications.service';
import {
  PAYMENT_PROVIDER,
  ProviderError,
  type Bank,
  type PaymentProvider,
} from '../payments/provider';
import { PrismaService } from '../prisma/prisma.service';

const INVITE_DAYS = 7;
const BANKS_TTL_MS = 12 * 3600_000;
/** Highest delivery fee a store can set: ₦50,000. */
export const MAX_DELIVERY_FEE_KOBO = 50_000 * 100;

export type ProfileInput = {
  name: string;
  description?: string;
  sells: string;
  city: string;
  state: string;
  businessAddress: string;
  contactPhone?: string;
  contactEmail?: string;
};

export type DeliveryInput = {
  rates: { state: string; feeKobo: number; etaText: string }[];
  pickupAddress: string | null;
};

const mask = (n: string | null) => (n ? `••••••${n.slice(-4)}` : null);

/**
 * Seller Centre settings (PRD §8.2): store profile, delivery fees and pickup,
 * team, and payout account. Anyone on the team can read them; only owners can
 * change them. Every change is audited.
 */
@Injectable()
export class StoreSettingsService {
  private readonly logger = new Logger(StoreSettingsService.name);
  private banksCache: { at: number; banks: Bank[] } | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
    private readonly email: EmailService,
    private readonly messaging: MessagingService,
    private readonly sessions: SessionService,
    private readonly limiter: RateLimiter,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    private readonly notifications: NotificationsService,
  ) {}

  async get(user: AuthUser, slug?: string) {
    const { store, role } = await membershipFor(this.prisma, user, slug);
    const m = await this.prisma.merchant.findUniqueOrThrow({
      where: { id: store.id },
      include: {
        deliveryRates: { orderBy: { state: 'asc' } },
        members: {
          include: {
            user: {
              select: { id: true, name: true, email: true, phone: true },
            },
          },
          orderBy: { role: 'asc' },
        },
        invites: {
          where: {
            acceptedAt: null,
            revokedAt: null,
            expiresAt: { gt: new Date() },
          },
          orderBy: { createdAt: 'desc' },
        },
      },
    });
    return {
      you: { role },
      profile: {
        slug: m.slug,
        name: m.name,
        status: m.status,
        description: m.description ?? '',
        sells: m.sells ?? '',
        city: m.city,
        state: m.state,
        businessAddress: m.businessAddress ?? '',
        contactPhone: m.contactPhone,
        contactEmail: m.contactEmail,
        cacNumber: m.cacNumber,
      },
      delivery: {
        pickupAddress: m.pickupAddress,
        rates: m.deliveryRates.map((r) => ({
          state: r.state,
          feeKobo: kobo(r.feeKobo),
          etaText: r.etaText,
        })),
      },
      team: {
        members: m.members.map((x) => ({
          userId: x.user.id,
          name: x.user.name,
          email: x.user.email,
          phone: x.user.phone,
          role: x.role,
          you: x.user.id === user.id,
        })),
        invites: m.invites.map((i) => ({
          id: i.id,
          name: i.name,
          email: i.email,
          role: i.role,
          expiresAt: i.expiresAt,
        })),
      },
      payout: m.payoutAccountNumber
        ? {
            bankCode: m.payoutBankCode,
            bankName: m.payoutBankName,
            accountNumber: mask(m.payoutAccountNumber),
            accountName: m.payoutAccountName,
            verifiedAt: m.payoutVerifiedAt,
          }
        : null,
    };
  }

  /* ---------- Store profile ---------- */

  async updateProfile(
    user: AuthUser,
    slug: string | undefined,
    input: ProfileInput,
  ) {
    const { store, role } = await membershipFor(this.prisma, user, slug);
    requireOwner(role);
    let contactPhone: string | null = null;
    if (input.contactPhone?.trim()) {
      contactPhone = normaliseNgMobile(input.contactPhone);
      if (!contactPhone)
        throw new BadRequestException(
          'Enter a Nigerian mobile number, such as 0803 555 0142.',
        );
    }
    const data = {
      name: input.name.trim(),
      description: input.description?.trim() || null,
      sells: input.sells.trim(),
      city: input.city.trim(),
      state: input.state,
      businessAddress: input.businessAddress.trim(),
      contactPhone,
      contactEmail: input.contactEmail?.trim().toLowerCase() || null,
    };
    await this.prisma.$transaction([
      this.prisma.merchant.update({ where: { id: store.id }, data }),
      this.audit(user, 'store.profile_updated', store.id, { name: data.name }),
    ]);
    return this.get(user, store.slug);
  }

  /* ---------- Delivery and pickup ---------- */

  async updateDelivery(
    user: AuthUser,
    slug: string | undefined,
    input: DeliveryInput,
  ) {
    const { store, role } = await membershipFor(this.prisma, user, slug);
    requireOwner(role);
    const seen = new Set<string>();
    for (const r of input.rates) {
      if (!(NIGERIAN_STATES as readonly string[]).includes(r.state))
        throw new BadRequestException(`${r.state} isn’t a Nigerian state.`);
      if (seen.has(r.state))
        throw new BadRequestException(`${r.state} is listed twice.`);
      seen.add(r.state);
    }
    const pickup = input.pickupAddress?.trim() || null;
    if (!input.rates.length && !pickup)
      throw new BadRequestException(
        'Offer delivery to at least one state, or pickup — otherwise customers can’t order.',
      );

    await this.prisma.$transaction(async (tx) => {
      await tx.deliveryRate.deleteMany({ where: { merchantId: store.id } });
      if (input.rates.length)
        await tx.deliveryRate.createMany({
          data: input.rates.map((r) => ({
            merchantId: store.id,
            state: r.state,
            feeKobo: BigInt(r.feeKobo),
            etaText: r.etaText.trim(),
          })),
        });
      await tx.merchant.update({
        where: { id: store.id },
        data: { pickupAddress: pickup },
      });
      await tx.auditLog.create({
        data: this.auditData(user, 'store.delivery_updated', store.id, {
          states: input.rates.map((r) => r.state),
          pickup: !!pickup,
        }),
      });
    });
    return this.get(user, store.slug);
  }

  /* ---------- Team ---------- */

  /**
   * What a new store still has to do before it can sell and be paid: each
   * step links to where it's done. `done` once everything is ticked.
   */
  async setup(user: AuthUser, slug?: string) {
    const store = await storeFor(this.prisma, user, slug);
    const [m, products, live, rates] = await Promise.all([
      this.prisma.merchant.findUniqueOrThrow({ where: { id: store.id } }),
      this.prisma.product.count({
        where: { merchantId: store.id, status: { not: 'ARCHIVED' } },
      }),
      this.prisma.product.count({
        where: { merchantId: store.id, status: 'PUBLISHED' },
      }),
      this.prisma.deliveryRate.count({ where: { merchantId: store.id } }),
    ]);
    const steps = [
      { id: 'approved', done: m.status === 'APPROVED', link: '/sell/start' },
      { id: 'product', done: products > 0, link: '/merchant/products/new' },
      {
        id: 'delivery',
        done: rates > 0 || !!m.pickupAddress,
        link: '/merchant/settings?tab=delivery',
      },
      {
        id: 'payout',
        done: !!m.payoutVerifiedAt,
        link: '/merchant/settings?tab=payouts',
      },
      { id: 'live', done: live > 0, link: '/merchant/products' },
    ];
    return { steps, done: steps.every((x) => x.done) };
  }

  async invite(
    user: AuthUser,
    slug: string | undefined,
    input: { name: string; email: string },
  ) {
    const { store, role } = await membershipFor(this.prisma, user, slug);
    requireOwner(role);
    await this.limiter.hit(
      `invite:store:${store.id}`,
      20,
      86_400,
      'Too many invitations today. Try again tomorrow.',
    );
    const email = input.email.trim().toLowerCase();
    const existing = await this.prisma.user.findUnique({
      where: { email },
      include: { memberships: true },
    });
    if (existing?.memberships.some((m) => m.merchantId === store.id))
      throw new ConflictException({
        code: 'ALREADY_MEMBER',
        message: 'That person is already on your team.',
      });

    const token = randomToken(32);
    await this.prisma.$transaction(async (tx) => {
      // A new invitation to the same address replaces any earlier one.
      await tx.staffInvite.updateMany({
        where: {
          merchantId: store.id,
          email,
          acceptedAt: null,
          revokedAt: null,
        },
        data: { revokedAt: new Date() },
      });
      const inv = await tx.staffInvite.create({
        data: {
          merchantId: store.id,
          email,
          name: input.name.trim(),
          tokenHash: sha256(token),
          invitedById: user.id,
          expiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000),
        },
      });
      await tx.auditLog.create({
        data: this.auditData(user, 'team.invited', store.id, {
          email,
          inviteId: inv.id,
        }),
      });
    });

    const link = `${this.config.get('WEB_URL', { infer: true })}/staff/invite/${token}`;
    await this.email.send({
      to: email,
      subject: `${user.name} invited you to ${store.name} on WakaTrade`,
      kind: 'staff_invite',
      text: `Hi ${input.name.trim().split(' ')[0]},\n\n${user.name} has invited you to help run ${store.name} on WakaTrade Seller Centre — managing orders and listings.\n\nAccept the invitation and set your password here:\n${link}\n\nThe link works for ${INVITE_DAYS} days. If you weren’t expecting this, you can ignore this email.`,
    });
    return this.get(user, store.slug);
  }

  async revokeInvite(
    user: AuthUser,
    slug: string | undefined,
    inviteId: string,
  ) {
    const { store, role } = await membershipFor(this.prisma, user, slug);
    requireOwner(role);
    const { count } = await this.prisma.staffInvite.updateMany({
      where: {
        id: inviteId,
        merchantId: store.id,
        acceptedAt: null,
        revokedAt: null,
      },
      data: { revokedAt: new Date() },
    });
    if (!count) throw new NotFoundException('Invitation not found');
    await this.audit(user, 'team.invite_revoked', store.id, { inviteId });
    return this.get(user, store.slug);
  }

  async removeMember(
    user: AuthUser,
    slug: string | undefined,
    memberUserId: string,
  ) {
    const { store, role } = await membershipFor(this.prisma, user, slug);
    requireOwner(role);
    if (memberUserId === user.id)
      throw new BadRequestException('You can’t remove yourself.');
    const member = await this.prisma.merchantMember.findUnique({
      where: {
        merchantId_userId: { merchantId: store.id, userId: memberUserId },
      },
    });
    if (!member) throw new NotFoundException('Team member not found');
    if (member.role === 'OWNER')
      throw new BadRequestException(
        'Owners can’t be removed here. Contact WakaTrade support.',
      );

    await this.prisma.$transaction(async (tx) => {
      await tx.merchantMember.delete({
        where: {
          merchantId_userId: { merchantId: store.id, userId: memberUserId },
        },
      });
      // No store left: no Seller Centre access.
      if (!(await tx.merchantMember.count({ where: { userId: memberUserId } })))
        await tx.userRole.deleteMany({
          where: { userId: memberUserId, role: 'MERCHANT' },
        });
      await tx.auditLog.create({
        data: this.auditData(user, 'team.member_removed', store.id, {
          userId: memberUserId,
        }),
      });
    });
    await this.sessions.revokeAllFor(memberUserId);
    return this.get(user, store.slug);
  }

  /** Public: what an invitation link is for, so the page can greet the person. */
  async inviteInfo(token: string) {
    const inv = await this.findInvite(token);
    const existing = await this.prisma.user.findUnique({
      where: { email: inv.email },
      select: { passwordHash: true },
    });
    return {
      store: inv.merchant.name,
      name: inv.name,
      email: inv.email,
      role: inv.role,
      hasAccount: !!existing?.passwordHash,
      expiresAt: inv.expiresAt,
    };
  }

  /**
   * Accepting proves the person receives mail at the invited address. New people
   * choose a password; someone who already has a staff account confirms theirs.
   */
  async acceptInvite(
    token: string,
    input: { name?: string; password: string },
  ) {
    const inv = await this.findInvite(token);
    const existing = await this.prisma.user.findUnique({
      where: { email: inv.email },
    });

    let userId: string;
    if (existing?.passwordHash) {
      const ok = await verifyPassword(input.password, existing.passwordHash);
      if (!ok) throw new UnauthorizedException('That password is incorrect.');
      userId = existing.id;
    } else {
      await verifyPassword(input.password, DUMMY_PASSWORD_HASH); // same timing either way
      if (input.password.length < 10)
        throw new BadRequestException(
          'Use at least 10 characters for your password.',
        );
      const passwordHash = await hashPassword(input.password);
      const name = input.name?.trim() || inv.name;
      userId = existing
        ? (
            await this.prisma.user.update({
              where: { id: existing.id },
              data: { passwordHash, emailVerifiedAt: new Date(), name },
            })
          ).id
        : (
            await this.prisma.user.create({
              data: {
                email: inv.email,
                name,
                passwordHash,
                emailVerifiedAt: new Date(),
              },
            })
          ).id;
    }

    const claimed = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.staffInvite.updateMany({
        where: { id: inv.id, acceptedAt: null, revokedAt: null },
        data: { acceptedAt: new Date() },
      });
      if (!count) return false;
      await tx.merchantMember.upsert({
        where: { merchantId_userId: { merchantId: inv.merchantId, userId } },
        create: { merchantId: inv.merchantId, userId, role: inv.role },
        update: {},
      });
      await tx.userRole.createMany({
        data: [{ userId, role: 'MERCHANT' }],
        skipDuplicates: true,
      });
      await tx.user.updateMany({
        where: { id: userId, emailVerifiedAt: null },
        data: { emailVerifiedAt: new Date() },
      });
      await tx.auditLog.create({
        data: {
          actorId: userId,
          actorRole: 'MERCHANT',
          action: 'team.invite_accepted',
          targetType: 'Merchant',
          targetId: inv.merchantId,
          data: { inviteId: inv.id },
        },
      });
      return true;
    });
    if (!claimed)
      throw new GoneException('This invitation was already used or withdrawn.');

    await this.notifications.toStore(
      inv.merchantId,
      {
        kind: 'team_joined',
        title: `${inv.name} joined your team`,
        body: `${inv.name} (${inv.email}) can now manage orders and listings.`,
        link: '/merchant/settings?tab=team',
      },
      { ownersOnly: true },
    );
    const owners = await this.ownerEmails(inv.merchantId);
    for (const to of owners)
      await this.email
        .send({
          to,
          subject: `${inv.name} joined ${inv.merchant.name} on WakaTrade`,
          kind: 'team_joined',
          text: `${inv.name} (${inv.email}) accepted your invitation and can now manage orders and listings for ${inv.merchant.name}.\n\nYou can remove them any time in Seller Centre → Settings → Team.`,
        })
        .catch(() => undefined);
    return { email: inv.email, store: inv.merchant.name };
  }

  private async findInvite(token: string) {
    if (!/^[A-Za-z0-9_-]{20,100}$/.test(token))
      throw new NotFoundException('Invitation not found');
    const inv = await this.prisma.staffInvite.findUnique({
      where: { tokenHash: sha256(token) },
      include: { merchant: { select: { name: true } } },
    });
    if (!inv) throw new NotFoundException('Invitation not found');
    if (inv.acceptedAt || inv.revokedAt || inv.expiresAt <= new Date())
      throw new GoneException(
        'This invitation has expired or was already used. Ask the store owner for a new one.',
      );
    return inv;
  }

  /* ---------- Payout account ---------- */

  async banks() {
    if (this.banksCache && Date.now() - this.banksCache.at < BANKS_TTL_MS)
      return this.banksCache.banks;
    const banks = (await this.provider.listBanks()).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    this.banksCache = { at: Date.now(), banks };
    return banks;
  }

  /** Looks up the account holder's name before saving, so the owner can check it. */
  async resolve(
    user: AuthUser,
    slug: string | undefined,
    bankCode: string,
    accountNumber: string,
  ) {
    const { store, role } = await membershipFor(this.prisma, user, slug);
    requireOwner(role);
    await this.limiter.hit(
      `payout-resolve:${store.id}`,
      20,
      3600,
      'Too many account lookups. Try again in an hour.',
    );
    const bank = (await this.banks()).find((b) => b.code === bankCode);
    if (!bank) throw new BadRequestException('Choose a bank from the list.');
    try {
      const { accountName } = await this.provider.resolveAccount(
        accountNumber,
        bankCode,
      );
      return { bankCode, bankName: bank.name, accountNumber, accountName };
    } catch (e) {
      if (e instanceof ProviderError && e.rejected)
        throw new BadRequestException({
          code: 'ACCOUNT_NOT_FOUND',
          message: `We couldn’t find account ${accountNumber} at ${bank.name}. Check the number and bank.`,
        });
      throw e;
    }
  }

  async savePayout(
    user: AuthUser,
    slug: string | undefined,
    bankCode: string,
    accountNumber: string,
  ) {
    const r = await this.resolve(user, slug, bankCode, accountNumber);
    const { store } = await membershipFor(this.prisma, user, slug);
    await this.prisma.$transaction([
      this.prisma.merchant.update({
        where: { id: store.id },
        data: {
          payoutBankCode: r.bankCode,
          payoutBankName: r.bankName,
          payoutAccountNumber: r.accountNumber,
          payoutAccountName: r.accountName,
          payoutVerifiedAt: new Date(),
          // A new account needs a new Paystack recipient before the next payout.
          payoutRecipientCode: null,
        },
      }),
      this.audit(user, 'store.payout_account_changed', store.id, {
        bank: r.bankName,
        account: mask(r.accountNumber),
        name: r.accountName,
      }),
    ]);

    await this.notifications.toStore(
      store.id,
      {
        kind: 'payout_changed',
        title: `Payout account changed to ${r.bankName} ${mask(r.accountNumber)}`,
        body: `Changed by ${user.name} to ${r.accountName}. If this wasn’t you, contact WakaTrade support immediately.`,
        link: '/merchant/settings?tab=payouts',
      },
      { ownersOnly: true },
    );
    // Bank-detail changes are a common fraud route: tell every owner, everywhere.
    const text = `The payout account for ${store.name} on WakaTrade was changed by ${user.name} to ${r.bankName} ${mask(r.accountNumber)} (${r.accountName}).\n\nIf you didn’t make this change, contact WakaTrade support immediately.`;
    const owners = await this.prisma.merchantMember.findMany({
      where: { merchantId: store.id, role: 'OWNER' },
      include: { user: { select: { email: true, phone: true } } },
    });
    for (const o of owners) {
      if (o.user.email)
        await this.email
          .send({
            to: o.user.email,
            subject: 'Your WakaTrade payout account was changed',
            kind: 'payout_changed',
            text,
          })
          .catch((e) =>
            this.logger.warn(`Payout alert email not sent: ${String(e)}`),
          );
      if (o.user.phone)
        await this.messaging
          .sendWhatsApp(o.user.phone, { kind: 'text', text })
          .catch((e) =>
            this.logger.warn(`Payout alert WhatsApp not sent: ${String(e)}`),
          );
    }
    return this.get(user, store.slug);
  }

  /* ---------- helpers ---------- */

  private async ownerEmails(merchantId: string) {
    const owners = await this.prisma.merchantMember.findMany({
      where: { merchantId, role: 'OWNER' },
      include: { user: { select: { email: true } } },
    });
    return owners.map((o) => o.user.email).filter((e): e is string => !!e);
  }

  private auditData(
    user: AuthUser,
    action: string,
    merchantId: string,
    data?: object,
  ) {
    return {
      actorId: user.id,
      actorRole: 'MERCHANT',
      action,
      targetType: 'Merchant',
      targetId: merchantId,
      data: data as never,
    };
  }

  private audit(
    user: AuthUser,
    action: string,
    merchantId: string,
    data?: object,
  ) {
    return this.prisma.auditLog.create({
      data: this.auditData(user, action, merchantId, data),
    });
  }
}
