import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import type { UsersService } from '@installment/core';
import { PermissionsGuard } from './permissions.guard';

function contextFor(required: string[]) {
  const reflector = { getAllAndOverride: vi.fn(() => required) } as unknown as Reflector;
  const ctx = {
    getHandler: () => undefined,
    getClass: () => undefined,
    switchToHttp: () => ({ getRequest: () => ({ user: { id: 'staff-1', userType: 'admin' } }) }),
  } as unknown as ExecutionContext;
  return { reflector, ctx };
}

function usersWith(held: string[], mustEnrol: boolean) {
  return {
    getPermissions: vi.fn(async () => new Set(held)),
    getById: vi.fn(async () => ({ id: 'staff-1' })),
    totpEnrollmentRequired: vi.fn(async () => mustEnrol),
  } as unknown as UsersService;
}

describe('PermissionsGuard', () => {
  it('lets a login holding the permission through', async () => {
    const { reflector, ctx } = contextFor(['users:read']);
    const guard = new PermissionsGuard(reflector, usersWith(['users:read'], false));
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
  });

  it('says so when the login must set up two-step sign-in first', async () => {
    const { reflector, ctx } = contextFor(['users:read']);
    const guard = new PermissionsGuard(reflector, usersWith([], true));
    const err = await guard.canActivate(ctx).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ForbiddenException);
    expect((err as ForbiddenException).getResponse()).toMatchObject({
      error: 'TotpEnrollmentRequired',
    });
  });

  it('answers a plain missing permission otherwise', async () => {
    const { reflector, ctx } = contextFor(['users:write']);
    const users = usersWith(['users:read'], false);
    const err = await new PermissionsGuard(reflector, users).canActivate(ctx).catch((e) => e);
    expect((err as ForbiddenException).message).toMatch(/Missing permission\(s\): users:write/);
    // Holding something means enrolment is not the reason: no second lookup.
    expect(users.totpEnrollmentRequired).not.toHaveBeenCalled();
  });
});
