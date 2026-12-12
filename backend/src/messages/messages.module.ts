import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Module,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { IsString, Length, Matches, IsOptional } from 'class-validator';
import { AuthGuard, CurrentUser, Roles } from '../auth/guards';
import type { AuthUser } from '../auth/session.service';
import { storeFor } from '../auth/store-access';
import { PrismaService } from '../prisma/prisma.service';
import { StoreMessagesService } from './store-messages.service';

class StoreQuery {
  @IsOptional()
  @Matches(/^[a-z0-9-]{2,60}$/)
  store?: string;
}

class TextBody {
  @IsString()
  @Length(1, 1000)
  text!: string;
}

class CustomerMessageBody extends TextBody {
  /** The store's part of the order, e.g. WT-261212-ABCD-A. */
  @Matches(/^WT-\d{6}-[A-Z0-9]{4,8}-[A-Z]$/)
  subRef!: string;
}

const ORDER_REF = /^WT-\d{6}-[A-Z0-9]{4,8}$/;
const SUB_REF = /^WT-\d{6}-[A-Z0-9]{4,8}-[A-Z]$/;

/** Seller Centre → Messages. */
@Controller('merchant/messages')
@UseGuards(AuthGuard)
@Roles('MERCHANT')
export class MerchantMessagesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly messages: StoreMessagesService,
  ) {}

  @Get()
  async inbox(@CurrentUser() user: AuthUser, @Query() q: StoreQuery) {
    const store = await storeFor(this.prisma, user, q.store);
    return this.messages.inbox(store.id);
  }

  @Get('unread-count')
  async unread(@CurrentUser() user: AuthUser, @Query() q: StoreQuery) {
    const store = await storeFor(this.prisma, user, q.store);
    return { unread: await this.messages.storeUnread(store.id) };
  }

  /** The conversation about one of the store's orders (empty until someone writes). */
  @Get('orders/:ref')
  async thread(
    @CurrentUser() user: AuthUser,
    @Param('ref') ref: string,
    @Query() q: StoreQuery,
  ) {
    if (!SUB_REF.test(ref))
      throw new BadRequestException('Invalid order reference');
    const store = await storeFor(this.prisma, user, q.store);
    return this.messages.storeThread(store.id, ref);
  }

  @Post('orders/:ref')
  @HttpCode(201)
  async send(
    @CurrentUser() user: AuthUser,
    @Param('ref') ref: string,
    @Body() body: TextBody,
    @Query() q: StoreQuery,
  ) {
    if (!SUB_REF.test(ref))
      throw new BadRequestException('Invalid order reference');
    const store = await storeFor(this.prisma, user, q.store);
    return this.messages.storeSend(user, store.id, ref, body.text);
  }
}

/** Customers: message the stores on their own order (web). */
@Controller('orders/:ref/messages')
@UseGuards(AuthGuard)
@Roles('CUSTOMER')
export class CustomerMessagesController {
  constructor(private readonly messages: StoreMessagesService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Param('ref') ref: string) {
    if (!ORDER_REF.test(ref))
      throw new BadRequestException('Invalid order reference');
    return this.messages.customerThreads(user.id, ref);
  }

  @Post()
  @HttpCode(201)
  async send(
    @CurrentUser() user: AuthUser,
    @Param('ref') ref: string,
    @Body() body: CustomerMessageBody,
  ) {
    if (!ORDER_REF.test(ref) || !body.subRef.startsWith(`${ref}-`))
      throw new BadRequestException('Invalid order reference');
    await this.messages.customerSend(user.id, body.subRef, body.text, 'WEB');
    return this.messages.customerThreads(user.id, ref);
  }
}

@Module({
  controllers: [MerchantMessagesController, CustomerMessagesController],
  providers: [StoreMessagesService],
  exports: [StoreMessagesService],
})
export class MessagesModule {}
