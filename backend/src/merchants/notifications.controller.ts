import {
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsBoolean, IsISO8601, IsOptional, Matches } from 'class-validator';
import { AuthGuard, CurrentUser, Roles } from '../auth/guards';
import type { AuthUser } from '../auth/session.service';
import { storeFor } from '../auth/store-access';
import { NotificationsService } from '../messaging/notifications.service';
import { PrismaService } from '../prisma/prisma.service';

class StoreQuery {
  @IsOptional()
  @Matches(/^[a-z0-9-]{2,60}$/)
  store?: string;
}

class ListQuery extends StoreQuery {
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  unread?: boolean;

  /** `nextBefore` from the previous page. */
  @IsOptional()
  @IsISO8601()
  before?: string;
}

/** Seller Centre → Notifications and the header bell. Each person has their own read state. */
@Controller('merchant/notifications')
@UseGuards(AuthGuard)
@Roles('MERCHANT')
export class MerchantNotificationsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  @Get()
  async list(@CurrentUser() user: AuthUser, @Query() q: ListQuery) {
    const store = await storeFor(this.prisma, user, q.store);
    return this.notifications.list(user.id, store.id, {
      unreadOnly: q.unread,
      before: q.before ? new Date(q.before) : undefined,
    });
  }

  /** Cheap enough to poll for the bell badge. */
  @Get('unread-count')
  async unread(@CurrentUser() user: AuthUser, @Query() q: StoreQuery) {
    const store = await storeFor(this.prisma, user, q.store);
    return { unread: await this.notifications.unreadCount(user.id, store.id) };
  }

  @Post(':id/read')
  @HttpCode(204)
  async read(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    await this.notifications.markRead(user.id, id);
  }

  @Post('read-all')
  @HttpCode(200)
  async readAll(@CurrentUser() user: AuthUser, @Query() q: StoreQuery) {
    const store = await storeFor(this.prisma, user, q.store);
    return { marked: await this.notifications.markAllRead(user.id, store.id) };
  }
}
