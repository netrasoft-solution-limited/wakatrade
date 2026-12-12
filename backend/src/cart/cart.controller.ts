import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Module,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Type } from 'class-transformer';
import { IsInt, IsUUID, Max, Min } from 'class-validator';
import type { Request, Response } from 'express';
import { optionalUser, readCookie } from '../auth/optional-user';
import { SessionService } from '../auth/session.service';
import type { Env } from '../config/env';
import { CartService, MAX_LINE_QTY } from './cart.service';

export const CART_COOKIE = 'wt_cart';

class AddItemBody {
  @IsUUID('4')
  variantId!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_LINE_QTY)
  qty!: number;
}

class SetQtyBody {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_LINE_QTY)
  qty!: number;
}

/** Cart for guests (cookie) and signed-in customers (session). */
@Controller('cart')
export class CartController {
  constructor(
    private readonly carts: CartService,
    private readonly sessions: SessionService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  private async cartId(req: Request, res: Response, create: boolean) {
    const user = await optionalUser(this.sessions, req);
    const result = await this.carts.resolve(
      { userId: user?.id ?? null, guestToken: readCookie(req, CART_COOKIE) },
      create,
    );
    if (result.newGuestToken) {
      res.cookie(CART_COOKIE, result.newGuestToken, {
        httpOnly: true,
        sameSite: 'lax',
        secure: ['staging', 'production'].includes(
          this.config.get('NODE_ENV', { infer: true }),
        ),
        path: '/',
        maxAge: 30 * 86_400_000,
      });
    }
    if (result.dropGuestToken) res.clearCookie(CART_COOKIE, { path: '/' });
    return result.cartId;
  }

  @Get()
  async get(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.carts.view(await this.cartId(req, res, false));
  }

  @Post('items')
  @HttpCode(200)
  async add(
    @Body() body: AddItemBody,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const id = (await this.cartId(req, res, true))!;
    await this.carts.add(id, body.variantId, body.qty);
    return this.carts.view(id);
  }

  @Patch('items/:variantId')
  async setQty(
    @Param('variantId', new ParseUUIDPipe({ version: '4' })) variantId: string,
    @Body() body: SetQtyBody,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const id = await this.cartId(req, res, false);
    if (id) await this.carts.setQty(id, variantId, body.qty);
    return this.carts.view(id);
  }

  @Delete('items/:variantId')
  async remove(
    @Param('variantId', new ParseUUIDPipe({ version: '4' })) variantId: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const id = await this.cartId(req, res, false);
    if (id) await this.carts.remove(id, variantId);
    return this.carts.view(id);
  }

  /** The customer has seen the price/stock changes and accepts them. */
  @Post('accept-changes')
  @HttpCode(200)
  async acceptChanges(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const id = await this.cartId(req, res, false);
    if (id) await this.carts.acceptChanges(id);
    return this.carts.view(id);
  }
}

@Module({
  controllers: [CartController],
  providers: [CartService],
  exports: [CartService],
})
export class CartModule {}
