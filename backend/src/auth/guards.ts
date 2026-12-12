import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Role } from '@prisma/client';
import type { Request } from 'express';
import {
  SessionService,
  tokenFromRequest,
  type AuthUser,
} from './session.service';

type AuthedRequest = Request & { user?: AuthUser };

const ROLES_KEY = 'roles';

/** Restricts a route to users holding at least one of these roles. Use with AuthGuard. */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);

/** The signed-in user (set by AuthGuard). */
export const CurrentUser = createParamDecorator(
  (_: unknown, ctx: ExecutionContext) =>
    ctx.switchToHttp().getRequest<AuthedRequest>().user,
);

/** Requires a valid session, then checks @Roles if present. */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly sessions: SessionService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const token = tokenFromRequest(req);
    const user = token ? await this.sessions.resolve(token) : null;
    if (!user) throw new UnauthorizedException('Sign in to continue');
    req.user = user;

    const required = this.reflector.getAllAndOverride<Role[] | undefined>(
      ROLES_KEY,
      [ctx.getHandler(), ctx.getClass()],
    );
    if (required?.length && !required.some((r) => user.roles.includes(r))) {
      throw new ForbiddenException('You don’t have access to this');
    }
    // Staff areas need a staff sign-in (email + password, short session), not a
    // customer's long phone session, even when that customer is also a merchant.
    if (
      required?.length &&
      !required.includes('CUSTOMER') &&
      user.method !== 'password'
    )
      throw new UnauthorizedException({
        code: 'STAFF_SIGN_IN_REQUIRED',
        message: 'Sign in with your staff email and password to continue.',
      });
    return true;
  }
}
