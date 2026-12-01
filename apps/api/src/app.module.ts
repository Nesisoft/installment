import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { LoggerModule } from 'nestjs-pino';
import { validateEnv, type Env } from './config/env.validation';
import { DbModule } from './db/db.module';
import { RedisModule } from './redis/redis.module';
import { CoreModule } from './core/core.module';
import { HealthModule } from './health/health.module';
import { ObservabilityModule } from './observability/observability.module';
import { WorkersModule } from './workers/workers.module';
import { AuthController } from './auth/auth.controller';
import { LoginThrottle } from './auth/login-throttle';
import { JwtAuthGuard } from './auth/jwt-auth.guard';
import { PermissionsGuard } from './auth/permissions.guard';
import { MerchantScopeGuard } from './auth/merchant-scope.guard';
import { RateLimitGuard, type RateLimitDefaults } from './common/rate-limit.guard';
import { MerchantsController } from './modules/merchants.controller';
import { StoresController } from './modules/stores.controller';
import { CategoriesController } from './modules/categories.controller';
import { ProductsController } from './modules/products.controller';
import { CatalogueController } from './modules/catalogue.controller';
import { StorefrontController } from './modules/storefront.controller';
import { SupportController } from './modules/support.controller';
import { LegalController } from './modules/legal.controller';
import { CustomersController } from './modules/customers.controller';
import { EmployersController } from './modules/employers.controller';
import { PlanTemplatesController } from './modules/plan-templates.controller';
import { UsersController } from './modules/users.controller';
import { ScoringController } from './modules/scoring.controller';
import { PlansController } from './modules/plans.controller';
import { ApplicationsController } from './modules/applications.controller';
import { TelcoHealthController } from './modules/telco-health.controller';
import { DeclineReasonsController } from './modules/decline-reasons.controller';
import { InstallmentsController } from './modules/installments.controller';
import { OrdersController } from './modules/orders.controller';
import { SettlementsController } from './modules/settlements.controller';
import { LedgerController } from './modules/ledger.controller';
import { RefundsController } from './modules/refunds.controller';
import { CollectionsController } from './modules/collections.controller';
import { MerchantPortalController } from './modules/merchant-portal.controller';
import { MerchantCatalogController } from './modules/merchant-catalog.controller';
import { MeController } from './modules/me.controller';
import { MeCommerceController } from './modules/me-commerce.controller';
import { MeShopperController } from './modules/me-shopper.controller';
import { WebhookController } from './modules/webhook.controller';
import {
  AdminUploadsController,
  MerchantUploadsController,
  ShopperUploadsController,
} from './media/uploads.controller';
import { MediaController } from './media/media.controller';
import { DomainExceptionFilter } from './common/domain-exception.filter';
import { IdempotencyInterceptor } from './common/idempotency.interceptor';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: validateEnv,
      envFilePath: ['../../.env', '.env'],
    }),
    LoggerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => {
        const isDev = config.get('NODE_ENV', { infer: true }) !== 'production';
        return {
          pinoHttp: {
            level: config.get('LOG_LEVEL', { infer: true }),
            transport: isDev ? { target: 'pino-pretty', options: { singleLine: true } } : undefined,
            redact: ['req.headers.authorization', 'req.headers.cookie'],
          },
        };
      },
    }),
    DbModule,
    RedisModule,
    CoreModule,
    HealthModule,
    ObservabilityModule,
    WorkersModule,
  ],
  controllers: [
    AuthController,
    MerchantsController,
    StoresController,
    CategoriesController,
    ProductsController,
    CatalogueController,
    StorefrontController,
    SupportController,
    LegalController,
    CustomersController,
    EmployersController,
    PlanTemplatesController,
    UsersController,
    ScoringController,
    PlansController,
    ApplicationsController,
    TelcoHealthController,
    DeclineReasonsController,
    InstallmentsController,
    OrdersController,
    SettlementsController,
    LedgerController,
    RefundsController,
    CollectionsController,
    MerchantPortalController,
    MerchantCatalogController,
    MeController,
    MeCommerceController,
    MeShopperController,
    WebhookController,
    MerchantUploadsController,
    AdminUploadsController,
    ShopperUploadsController,
    MediaController,
  ],
  providers: [
    MerchantScopeGuard,
    LoginThrottle,
    { provide: APP_FILTER, useClass: DomainExceptionFilter },
    // Replay protection for money-mutating routes marked @Idempotent().
    { provide: APP_INTERCEPTOR, useClass: IdempotencyInterceptor },
    {
      provide: 'RATE_LIMIT_DEFAULTS',
      useFactory: (config: ConfigService<Env, true>): RateLimitDefaults => ({
        enabled: config.get('RATE_LIMIT_ENABLED', { infer: true }),
        limit: config.get('RATE_LIMIT_LIMIT', { infer: true }),
        windowSeconds: config.get('RATE_LIMIT_WINDOW_SECONDS', { infer: true }),
      }),
      inject: [ConfigService],
    },
    // Order matters. Authenticate first so the limiter can bucket a known user
    // by identity rather than by IP (many customers share one mobile-network
    // address). Then limit — ahead of the permissions guard, which reads the
    // database on every request and is the thing worth protecting.
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RateLimitGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
  ],
})
export class AppModule {}
