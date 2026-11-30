import { Controller, Get, Inject } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { SupportInfo } from '@installment/api-types';
import { Public } from '../auth/decorators';
import type { Env } from '../config/env.validation';

/**
 * How to reach Ejua, for the apps' Help & support screens.
 *
 * Served rather than built into the apps, so a new support number reaches a
 * phone that installed the app months ago without a release. Public, because
 * a shopper who cannot sign in is exactly who needs it. Nothing here is
 * secret: it is what the screen prints.
 */
@ApiTags('storefront')
@Controller('storefront')
export class SupportController {
  // By explicit token: the test build ignores `emitDecoratorMetadata`.
  constructor(@Inject(ConfigService) private readonly config: ConfigService<Env, true>) {}

  @Public()
  @Get('support')
  @ApiOperation({
    summary: 'Support contacts and the seller website, for the Help screens',
    description: 'Each field is null when the deployment has not set it.',
  })
  support(): SupportInfo {
    return {
      phone: this.config.get('SUPPORT_PHONE', { infer: true }) ?? null,
      whatsapp: this.config.get('SUPPORT_WHATSAPP', { infer: true }) ?? null,
      email: this.config.get('SUPPORT_EMAIL', { infer: true }) ?? null,
      hours: this.config.get('SUPPORT_HOURS', { infer: true }) ?? null,
      sell_url: this.config.get('SELL_SITE_URL', { infer: true }) ?? null,
    };
  }
}
