import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { UsersService } from '@installment/core';
import { PERMISSIONS_KEY, type AuthenticatedUser } from './decorators';

/** Enforces @RequirePermissions(...) by resolving the user's RBAC permissions. */
@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly users: UsersService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const required = this.reflector.getAllAndOverride<string[]>(PERMISSIONS_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!required || required.length === 0) return true;

    const req = ctx.switchToHttp().getRequest<{ user?: AuthenticatedUser }>();
    const user = req.user;
    if (!user) throw new ForbiddenException('Authentication required');

    const held = await this.users.getPermissions(user.id);
    const missing = required.filter((p) => !held.has(p));
    if (missing.length > 0) {
      // Holding nothing may mean the account owes two-step sign-in set-up.
      // Said in so many words, so the console can send them to do it, rather
      // than every page failing with a bare 403 — which is what a session from
      // before the policy took effect would otherwise see.
      if (held.size === 0 && (await this.mustEnrollTotp(user.id))) {
        throw new ForbiddenException({
          error: 'TotpEnrollmentRequired',
          message: 'Set up two-step sign-in to continue.',
        });
      }
      throw new ForbiddenException(`Missing permission(s): ${missing.join(', ')}`);
    }
    return true;
  }

  private async mustEnrollTotp(userId: string): Promise<boolean> {
    const row = await this.users.getById(userId).catch(() => null);
    return row ? this.users.totpEnrollmentRequired(row) : false;
  }
}
