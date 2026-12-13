import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Module,
  Param,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { PaymentMethod } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import type { Request, Response } from 'express';
import { AuthGuard, CurrentUser, Roles } from '../auth/guards';
import { optionalUser, readCookie } from '../auth/optional-user';
import { SessionService, type AuthUser } from '../auth/session.service';
import { CART_COOKIE, CartModule } from '../cart/cart.controller';
import { CartService } from '../cart/cart.service';
import { NIGERIAN_STATES } from '../common/nigeria';
import type { MethodChoice } from './checkout.plan';
import { PromotionsModule } from '../promotions/promotions.module';
import { CheckoutService } from './checkout.service';
import { ReservationExpiryService } from './reservation-expiry.service';

class AddressDto {
  @IsIn(NIGERIAN_STATES)
  state!: string;

  @IsString()
  @Length(2, 80)
  area!: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  line?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  instructions?: string;
}

class QuoteBody {
  @IsIn(NIGERIAN_STATES)
  state!: string;

  /** { "<store-slug>": "DELIVERY" | "PICKUP" } */
  @IsOptional()
  @IsObject()
  methods?: Record<string, string>;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  promoCode?: string;
}

class PlaceOrderBody {
  /** Client-generated UUID; resending the same one never creates a second order. */
  @IsUUID('4')
  idempotencyKey!: string;

  @IsString()
  @Length(2, 80)
  contactName!: string;

  /** Delivery phone (Nigerian mobile, any format). Needed unless the account has one. */
  @IsOptional()
  @IsString()
  @MaxLength(20)
  contactPhone?: string;

  @ValidateNested()
  @Type(() => AddressDto)
  address!: AddressDto;

  @IsOptional()
  @IsObject()
  methods?: Record<string, string>;

  @IsEnum(PaymentMethod)
  paymentMethod!: PaymentMethod;

  @IsBoolean()
  whatsappUpdates!: boolean;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  expectedTotalKobo!: number;

  /** A promotion code the customer applied at checkout. */
  @IsOptional()
  @IsString()
  @MaxLength(30)
  promoCode?: string;
}

function parseMethods(raw?: Record<string, string>): MethodChoice | undefined {
  if (!raw) return undefined;
  const out: MethodChoice = {};
  for (const [slug, method] of Object.entries(raw)) {
    if (
      !/^[a-z0-9-]{1,60}$/.test(slug) ||
      (method !== 'DELIVERY' && method !== 'PICKUP')
    ) {
      throw new BadRequestException(
        'methods must map store slugs to DELIVERY or PICKUP',
      );
    }
    out[slug] = method;
  }
  return out;
}

@Controller()
export class CheckoutController {
  constructor(
    private readonly checkout: CheckoutService,
    private readonly carts: CartService,
    private readonly sessions: SessionService,
  ) {}

  private async cartIdFor(req: Request, userId: string | null) {
    return (
      await this.carts.resolve(
        { userId, guestToken: readCookie(req, CART_COOKIE) },
        false,
      )
    ).cartId;
  }

  /** Delivery options, fees and totals for the current cart. Open to guests. */
  @Post('checkout/quote')
  @HttpCode(200)
  async quote(@Body() body: QuoteBody, @Req() req: Request) {
    const user = await optionalUser(this.sessions, req);
    const cartId = await this.cartIdFor(req, user?.id ?? null);
    return this.checkout.quote(
      cartId,
      body.state,
      parseMethods(body.methods),
      body.promoCode,
      user?.id ?? null,
    );
  }

  @Post('checkout/orders')
  @UseGuards(AuthGuard)
  @Roles('CUSTOMER')
  async place(
    @Body() body: PlaceOrderBody,
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const cartId = await this.cartIdFor(req, user.id);
    const result = await this.checkout.placeOrder(user.id, cartId, {
      ...body,
      methods: parseMethods(body.methods),
    });
    res.status(result.replayed ? 200 : 201);
    return result.order;
  }

  @Get('orders')
  @UseGuards(AuthGuard)
  @Roles('CUSTOMER')
  mine(@CurrentUser() user: AuthUser) {
    return this.checkout.ordersForCustomer(user.id);
  }

  @Get('orders/:ref')
  @UseGuards(AuthGuard)
  @Roles('CUSTOMER')
  one(@CurrentUser() user: AuthUser, @Param('ref') ref: string) {
    if (!/^WT-\d{6}-[A-Z0-9]{4,8}$/.test(ref))
      throw new BadRequestException('Invalid order reference');
    return this.checkout.orderForCustomer(user.id, ref);
  }
}

@Module({
  imports: [CartModule, PromotionsModule],
  controllers: [CheckoutController],
  providers: [CheckoutService, ReservationExpiryService],
  exports: [CheckoutService, ReservationExpiryService],
})
export class CheckoutModule {}
