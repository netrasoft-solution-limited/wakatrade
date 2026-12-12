import {
  Body,
  Controller,
  Get,
  HttpCode,
  Module,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Anthropic from '@anthropic-ai/sdk';
import { IsIn, IsOptional, IsString, Length } from 'class-validator';
import { AuthGuard, CurrentUser, Roles } from '../auth/guards';
import type { AuthUser } from '../auth/session.service';
import { CartModule } from '../cart/cart.controller';
import { CatalogueModule } from '../catalogue/catalogue.controller';
import { CheckoutModule } from '../checkout/checkout.controller';
import type { Env } from '../config/env';
import { MessagesModule } from '../messages/messages.module';
import { PaymentsModule } from '../payments/payments.controller';
import { AgentService } from './agent.service';
import { CheckoutConfirmation } from './checkout-confirmation.service';
import { CLAUDE_CLIENT, ClaudeBrain } from './claude-brain';
import { HandoverService } from './handover.service';
import { MenuBrain } from './menu-brain';
import { ShoppingTools } from './shopping-tools';

class ListQuery {
  @IsOptional()
  @IsIn(['OPEN', 'RESOLVED'])
  status?: 'OPEN' | 'RESOLVED';
}

class ReplyBody {
  @IsString()
  @Length(1, 2000)
  text!: string;
}

class ResolveBody {
  /** What was done, e.g. "Refund confirmed with the seller; customer informed". */
  @IsString()
  @Length(5, 300)
  note!: string;
}

/** Support inbox for chats handed over by the assistant (PRD §7.5). */
@Controller('admin/support/handovers')
@UseGuards(AuthGuard)
@Roles('ADMIN', 'SUPPORT')
export class HandoversController {
  constructor(private readonly handovers: HandoverService) {}

  @Get()
  list(@Query() q: ListQuery) {
    return this.handovers.list(q.status);
  }

  @Get(':id')
  detail(@Param('id', new ParseUUIDPipe({ version: '4' })) id: string) {
    return this.handovers.detail(id);
  }

  @Post(':id/reply')
  @HttpCode(200)
  reply(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() body: ReplyBody,
    @CurrentUser() user: AuthUser,
  ) {
    return this.handovers.reply(id, user, body.text.trim());
  }

  @Post(':id/resolve')
  @HttpCode(200)
  resolve(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() body: ResolveBody,
    @CurrentUser() user: AuthUser,
  ) {
    return this.handovers.resolve(id, user, body.note.trim());
  }
}

@Module({
  imports: [
    CatalogueModule,
    CartModule,
    CheckoutModule,
    PaymentsModule,
    MessagesModule,
  ],
  controllers: [HandoversController],
  providers: [
    {
      provide: CLAUDE_CLIENT,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => {
        const apiKey = config.get('ANTHROPIC_API_KEY', { infer: true });
        return config.get('AGENT_MODE', { infer: true }) === 'claude' && apiKey
          ? new Anthropic({ apiKey, timeout: 60_000, maxRetries: 2 })
          : null;
      },
    },
    ShoppingTools,
    CheckoutConfirmation,
    HandoverService,
    ClaudeBrain,
    MenuBrain,
    AgentService,
  ],
  exports: [AgentService, HandoverService],
})
export class AgentModule {}
