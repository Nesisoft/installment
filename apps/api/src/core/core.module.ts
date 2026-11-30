import { Global, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type Redis from 'ioredis';
import {
  ApplicationsService,
  AttemptRepository,
  AuditLogger,
  AuthService,
  TotpCipher,
  CustomerEmploymentService,
  ChargeReceiptService,
  CollectionsNotifierService,
  CollectionsService,
  CustomerPlansService,
  CustomersService,
  DebitRunner,
  DefaultService,
  EmployersService,
  VerifyRunner,
  EventBus,
  FeatureCollector,
  DrizzleIdempotencyStore,
  IdempotencyService,
  JwtService,
  LedgerService,
  LedgerIntegrityService,
  ManualReviewGhanaCardVerifier,
  MerchantOrderAlerts,
  MerchantsService,
  OtpService,
  PasswordService,
  MerchantKycService,
  PayoutAccountService,
  PushNotifier,
  MerchantDashboardService,
  NotificationService,
  PaymentService,
  PaymentLinkDispatcher,
  PayoutRecorder,
  ReminderRunner,
  ReconciliationService,
  RefundService,
  OpsMetricsService,
  ReserveReleaseService,
  SettlementService,
  PlanTemplatesService,
  PlanCashLedger,
  RedisLock,
  RulesetLoader,
  ScheduleStateService,
  DEFAULT_RULESET,
  SYSTEM_ACTORS,
  ScoringEngine,
  ScoringService,
  CustomerCreditService,
  InstallmentsFeedService,
  LateFeeService,
  PlanQuoteService,
  StuckScheduleRunner,
  TelcoHealthMonitor,
  UsersService,
  WebhookService,
  DeclineReasonReport,
  SellersOwingReport,
  type PushSender,
  type SmsSender,
  CardAuthorizationService,
} from '@installment/core';
import {
  AddressesService,
  CartService,
  CategoriesService,
  CheckoutDecisionService,
  DevicesService,
  FulfilmentService,
  MediaService,
  MerchantStatsService,
  MerchantOrdersService,
  AdminOrdersService,
  AdminCatalogService,
  MerchantPlansService,
  CustomerReturnsService,
  MerchantReturnsService,
  ReturnsService,
  ReviewsService,
  StorefrontService,
  WishlistService,
  InventoryService,
  OrdersService,
  ProductsService,
  StoresService,
  provisionStore,
  OrderPaymentService,
} from '@installment/commerce';
import { PaystackClient } from '@installment/paystack-client';
import type { StorageDriver } from '@installment/storage-client';
import type { Database } from '@installment/db';
import { captureAlert } from '../common/alerting';
import { DRIZZLE } from '../db/db.module';
import { REDIS } from '../redis/redis.module';
import { RedisTelcoHealthStore } from './redis-telco-store';
import type { Env } from '../config/env.validation';
import { RedisOtpStore } from './redis-otp-store';
import { createSmsSender } from './sms-sender.factory';
import { StandInDomainCheck } from '../config/standin-domain.check';
import { CREDIT_POLICY, type CreditPolicy } from './credit-policy';
import { createPushSender } from './push-sender.factory';
import { BullMqRetryScheduler } from '../workers/bullmq-retry-scheduler';
import { createDriverFromEnv, resolveMediaBaseUrl } from './storage.factory';
import { LocalMediaConfig } from '../media/local-media.config';
import { UploadsService } from '../media/uploads.service';

export const SMS_SENDER = Symbol('SMS_SENDER');
export const PUSH_SENDER = Symbol('PUSH_SENDER');
/** The cipher for two-step sign-in secrets, or null when TOTP_ENCRYPTION_KEY is unset. */
export const TOTP_CIPHER = Symbol('TOTP_CIPHER');
export const STORAGE_DRIVER = Symbol('STORAGE_DRIVER');

/**
 * Wires the framework-free @installment/core services into Nest providers.
 * Core stays NestJS-agnostic; all DI/config plumbing lives here.
 */
@Global()
@Module({
  providers: [
    // Warns at boot when the stand-in email domain would deliver mail.
    StandInDomainCheck,
    { provide: AuditLogger, useFactory: () => new AuditLogger() },
    { provide: PasswordService, useFactory: () => new PasswordService() },
    {
      provide: JwtService,
      useFactory: (config: ConfigService<Env, true>) =>
        new JwtService({
          accessSecret: config.get('JWT_ACCESS_SECRET', { infer: true }),
          refreshSecret: config.get('JWT_REFRESH_SECRET', { infer: true }),
          accessTtlSeconds: config.get('JWT_ACCESS_TTL_SECONDS', { infer: true }),
          refreshTtlSeconds: config.get('JWT_REFRESH_TTL_SECONDS', { infer: true }),
          issuer: 'installment',
        }),
      inject: [ConfigService],
    },
    {
      provide: OtpService,
      useFactory: (redis: Redis) => new OtpService(new RedisOtpStore(redis)),
      inject: [REDIS],
    },
    {
      provide: SMS_SENDER,
      useFactory: (config: ConfigService<Env, true>) => createSmsSender(config),
      inject: [ConfigService],
    },
    {
      provide: PUSH_SENDER,
      useFactory: (config: ConfigService<Env, true>) => createPushSender(config),
      inject: [ConfigService],
    },
    {
      provide: PushNotifier,
      useFactory: (db: Database, devices: DevicesService, push: PushSender) =>
        new PushNotifier(db, devices, push),
      inject: [DRIZZLE, DevicesService, PUSH_SENDER],
    },
    {
      provide: TOTP_CIPHER,
      useFactory: (config: ConfigService<Env, true>): TotpCipher | null => {
        const key = config.get('TOTP_ENCRYPTION_KEY', { infer: true });
        if (key) return new TotpCipher(key);
        if (config.get('NODE_ENV', { infer: true }) === 'production') {
          new Logger('TwoStepSignIn').warn(
            'TOTP_ENCRYPTION_KEY is not set: staff two-step sign-in is off, and the console is ' +
              'protected by passwords alone. Set it to a long random string.',
          );
        }
        return null;
      },
      inject: [ConfigService],
    },
    {
      provide: UsersService,
      useFactory: (
        db: Database,
        audit: AuditLogger,
        passwords: PasswordService,
        config: ConfigService<Env, true>,
        cipher: TotpCipher | null,
      ) =>
        new UsersService(db, audit, passwords, {
          // Without the key nobody could set it up, so requiring it would lock
          // the console out.
          staffTotp: cipher ? config.get('STAFF_TOTP_REQUIRED_FOR', { infer: true }) : 'none',
        }),
      inject: [DRIZZLE, AuditLogger, PasswordService, ConfigService, TOTP_CIPHER],
    },
    {
      provide: MerchantsService,
      useFactory: (db: Database, audit: AuditLogger) => new MerchantsService(db, audit),
      inject: [DRIZZLE, AuditLogger],
    },
    {
      provide: MerchantKycService,
      useFactory: (db: Database, audit: AuditLogger) => new MerchantKycService(db, audit),
      inject: [DRIZZLE, AuditLogger],
    },
    {
      provide: PayoutAccountService,
      // The guard is what replacing an existing account takes: a code texted to
      // the merchant's phone, and a notice to it afterwards.
      useFactory: (
        db: Database,
        audit: AuditLogger,
        paystack: PaystackClient,
        otp: OtpService,
        sms: SmsSender,
        config: ConfigService<Env, true>,
        notifications: NotificationService,
      ) =>
        new PayoutAccountService(db, audit, paystack, {
          otp,
          sms,
          smsSenderId: config.get('SMS_SENDER_ID', { infer: true }),
          notifications,
        }),
      inject: [
        DRIZZLE,
        AuditLogger,
        PaystackClient,
        OtpService,
        SMS_SENDER,
        ConfigService,
        NotificationService,
      ],
    },
    {
      provide: StoresService,
      useFactory: (db: Database, audit: AuditLogger) => new StoresService(db, audit),
      inject: [DRIZZLE, AuditLogger],
    },
    {
      provide: CategoriesService,
      useFactory: (db: Database, audit: AuditLogger) => new CategoriesService(db, audit),
      inject: [DRIZZLE, AuditLogger],
    },
    {
      provide: ProductsService,
      useFactory: (db: Database, audit: AuditLogger) => new ProductsService(db, audit),
      inject: [DRIZZLE, AuditLogger],
    },
    {
      provide: OpsMetricsService,
      useFactory: (db: Database, refunds: RefundService) => new OpsMetricsService(db, refunds),
      inject: [DRIZZLE, RefundService],
    },
    {
      provide: AdminCatalogService,
      useFactory: (db: Database, products: ProductsService, media: MediaService) =>
        new AdminCatalogService(db, products, media),
      inject: [DRIZZLE, ProductsService, MediaService],
    },
    {
      provide: InventoryService,
      useFactory: (db: Database) => new InventoryService(db),
      inject: [DRIZZLE],
    },
    {
      provide: AddressesService,
      useFactory: (db: Database) => new AddressesService(db),
      inject: [DRIZZLE],
    },
    {
      provide: STORAGE_DRIVER,
      useFactory: (config: ConfigService<Env, true>) => createDriverFromEnv(config),
      inject: [ConfigService],
    },
    {
      provide: UploadsService,
      useFactory: (config: ConfigService<Env, true>, driver: StorageDriver) =>
        new UploadsService(driver, {
          maxUploadBytes: config.get('STORAGE_MAX_UPLOAD_BYTES', { infer: true }),
          uploadTtlSeconds: config.get('STORAGE_UPLOAD_TTL_SECONDS', { infer: true }),
        }),
      inject: [ConfigService, STORAGE_DRIVER],
    },
    {
      provide: LocalMediaConfig,
      useFactory: (config: ConfigService<Env, true>) =>
        new LocalMediaConfig(
          config.get('STORAGE_DRIVER', { infer: true }) === 'local',
          config.get('STORAGE_LOCAL_DIR', { infer: true }),
          config.get('STORAGE_UPLOAD_SECRET', { infer: true }),
          config.get('STORAGE_MAX_UPLOAD_BYTES', { infer: true }),
        ),
      inject: [ConfigService],
    },
    {
      provide: MediaService,
      // Both MEDIA_BASE_URL and the driver's public prefix unset means every
      // image URL resolves to null, which the apps render as their placeholder
      // tile rather than a broken image — so a deployment without object
      // storage degrades quietly instead of loudly.
      useFactory: (config: ConfigService<Env, true>, driver: StorageDriver) =>
        new MediaService(
          resolveMediaBaseUrl(config.get('MEDIA_BASE_URL', { infer: true }), driver),
        ),
      inject: [ConfigService, STORAGE_DRIVER],
    },
    {
      provide: StorefrontService,
      useFactory: (db: Database, media: MediaService) => new StorefrontService(db, media),
      inject: [DRIZZLE, MediaService],
    },
    {
      provide: FulfilmentService,
      // The plans service is what turns a delivery into a reserve release, so a
      // deployment without it would mark orders delivered and never start the
      // merchant's payout clock.
      useFactory: (
        db: Database,
        audit: AuditLogger,
        plans: CustomerPlansService,
        push: PushNotifier,
      ) => new FulfilmentService(db, audit, plans, push),
      inject: [DRIZZLE, AuditLogger, CustomerPlansService, PushNotifier],
    },
    {
      provide: WishlistService,
      useFactory: (db: Database, storefront: StorefrontService) =>
        new WishlistService(db, storefront),
      inject: [DRIZZLE, StorefrontService],
    },
    {
      provide: ReviewsService,
      useFactory: (db: Database) => new ReviewsService(db),
      inject: [DRIZZLE],
    },
    {
      provide: DevicesService,
      useFactory: (db: Database) => new DevicesService(db),
      inject: [DRIZZLE],
    },
    {
      provide: PlanQuoteService,
      useFactory: (db: Database) => new PlanQuoteService(db),
      inject: [DRIZZLE],
    },
    {
      provide: CustomerCreditService,
      useFactory: (db: Database) => new CustomerCreditService(db),
      inject: [DRIZZLE],
    },
    {
      provide: InstallmentsFeedService,
      useFactory: (db: Database) => new InstallmentsFeedService(db),
      inject: [DRIZZLE],
    },
    {
      provide: LateFeeService,
      useFactory: (db: Database, audit: AuditLogger) => new LateFeeService(db, audit),
      inject: [DRIZZLE, AuditLogger],
    },
    {
      provide: CartService,
      useFactory: (db: Database, media: MediaService) => new CartService(db, media),
      inject: [DRIZZLE, MediaService],
    },
    {
      provide: OrdersService,
      useFactory: (
        db: Database,
        inventory: InventoryService,
        applications: ApplicationsService,
        plans: CustomerPlansService,
        ledger: LedgerService,
        audit: AuditLogger,
        fulfilment: FulfilmentService,
        pushNotifier: PushNotifier,
        notifications: NotificationService,
        merchants: MerchantsService,
      ) =>
        new OrdersService(
          db,
          inventory,
          applications,
          plans,
          ledger,
          audit,
          fulfilment,
          // Tells the seller an order is waiting. Optional on the service, so
          // the fixtures that predate it stay as they are; wired here because
          // in a running deployment somebody has to be told. By push, and by
          // SMS to the shop phone when no handset took it (a seller on the
          // website has none).
          new MerchantOrderAlerts({ push: pushNotifier, sms: notifications, merchants }),
        ),
      inject: [
        DRIZZLE,
        InventoryService,
        ApplicationsService,
        CustomerPlansService,
        LedgerService,
        AuditLogger,
        FulfilmentService,
        PushNotifier,
        NotificationService,
        MerchantsService,
      ],
    },
    {
      provide: CheckoutDecisionService,
      useFactory: (
        db: Database,
        orders: OrdersService,
        applications: ApplicationsService,
        scoring: ScoringService,
        plans: CustomerPlansService,
        credit: CustomerCreditService,
      ) => new CheckoutDecisionService(db, orders, applications, scoring, plans, credit),
      inject: [
        DRIZZLE,
        OrdersService,
        ApplicationsService,
        ScoringService,
        CustomerPlansService,
        CustomerCreditService,
      ],
    },
    {
      provide: CustomersService,
      // Real NIA verification arrives in a later phase. Until it does, the
      // decision is a compliance officer's, made against the scan the console
      // now shows them — so bind the verifier that says so in the audit trail
      // rather than the test mock, whose `{ mock: true }` payload claimed a
      // check that never happened.
      useFactory: (db: Database, audit: AuditLogger) =>
        new CustomersService(db, audit, new ManualReviewGhanaCardVerifier()),
      inject: [DRIZZLE, AuditLogger],
    },
    {
      provide: EmployersService,
      useFactory: (db: Database, audit: AuditLogger) => new EmployersService(db, audit),
      inject: [DRIZZLE, AuditLogger],
    },
    {
      provide: CustomerEmploymentService,
      useFactory: (db: Database, audit: AuditLogger) => new CustomerEmploymentService(db, audit),
      inject: [DRIZZLE, AuditLogger],
    },
    {
      provide: PlanTemplatesService,
      useFactory: (db: Database, audit: AuditLogger) => new PlanTemplatesService(db, audit),
      inject: [DRIZZLE, AuditLogger],
    },
    {
      provide: ApplicationsService,
      useFactory: (db: Database, audit: AuditLogger) => new ApplicationsService(db, audit),
      inject: [DRIZZLE, AuditLogger],
    },
    {
      // One reading of the CREDIT_* settings, for the engine and for the
      // console, which shows staff what verifying a job or recording consent
      // actually does.
      provide: CREDIT_POLICY,
      useFactory: (config: ConfigService<Env, true>): CreditPolicy => ({
        starter: {
          maxFinancedGhs: config.get('CREDIT_STARTER_MAX_FINANCED_GHS', { infer: true }),
          maxFinancedWithEmployerGhs: config.get('CREDIT_STARTER_MAX_FINANCED_EMPLOYER_GHS', {
            infer: true,
          }),
          maxFinancedWithPayrollGhs: config.get('CREDIT_STARTER_MAX_FINANCED_PAYROLL_GHS', {
            infer: true,
          }),
        },
        scoredLimits: {
          payrollConsentMultiplier: config.get('CREDIT_PAYROLL_LIMIT_MULTIPLIER', { infer: true }),
        },
      }),
      inject: [ConfigService],
    },
    {
      provide: ScoringService,
      useFactory: (db: Database, applications: ApplicationsService, credit: CreditPolicy) =>
        new ScoringService(
          db,
          FeatureCollector.fromDb(db),
          new ScoringEngine(DEFAULT_RULESET, credit.starter, credit.scoredLimits),
          applications,
        ),
      inject: [DRIZZLE, ApplicationsService, CREDIT_POLICY],
    },
    {
      provide: RulesetLoader,
      useFactory: (db: Database) => new RulesetLoader(db),
      inject: [DRIZZLE],
    },
    {
      provide: LedgerService,
      useFactory: (db: Database) => new LedgerService(db),
      inject: [DRIZZLE],
    },
    {
      provide: LedgerIntegrityService,
      useFactory: (db: Database) => new LedgerIntegrityService(db),
      inject: [DRIZZLE],
    },
    {
      provide: PlanCashLedger,
      useFactory: (ledger: LedgerService) => new PlanCashLedger(ledger),
      inject: [LedgerService],
    },
    {
      provide: PayoutRecorder,
      useFactory: (db: Database, ledger: LedgerService) => new PayoutRecorder(db, ledger),
      inject: [DRIZZLE, LedgerService],
    },
    {
      provide: ReserveReleaseService,
      useFactory: (db: Database, ledger: LedgerService) => new ReserveReleaseService(db, ledger),
      inject: [DRIZZLE, LedgerService],
    },
    {
      provide: DefaultService,
      useFactory: (db: Database, ledger: LedgerService, reserves: ReserveReleaseService) =>
        new DefaultService(db, ledger, reserves),
      inject: [DRIZZLE, LedgerService, ReserveReleaseService],
    },
    {
      provide: SettlementService,
      useFactory: (
        db: Database,
        ledger: LedgerService,
        audit: AuditLogger,
        paystack: PaystackClient,
      ) => new SettlementService(db, ledger, audit, paystack),
      inject: [DRIZZLE, LedgerService, AuditLogger, PaystackClient],
    },
    {
      provide: RefundService,
      useFactory: (
        db: Database,
        ledger: LedgerService,
        audit: AuditLogger,
        paystack: PaystackClient,
      ) => new RefundService(db, ledger, audit, paystack),
      inject: [DRIZZLE, LedgerService, AuditLogger, PaystackClient],
    },
    {
      provide: ReconciliationService,
      useFactory: (
        db: Database,
        settlement: SettlementService,
        paystack: PaystackClient,
        refunds: RefundService,
      ) => new ReconciliationService(db, settlement, paystack, refunds, paystack),
      inject: [DRIZZLE, SettlementService, PaystackClient, RefundService],
    },
    {
      provide: MerchantDashboardService,
      useFactory: (db: Database, ledger: LedgerService) => new MerchantDashboardService(db, ledger),
      inject: [DRIZZLE, LedgerService],
    },
    {
      provide: ReturnsService,
      // The refund recorder is what turns an approved return into money the
      // buyer is actually owed; without it the books would be reversed and
      // nothing would ever pay them. The notifier tells them what was decided.
      useFactory: (
        db: Database,
        ledger: LedgerService,
        audit: AuditLogger,
        inventory: InventoryService,
        refunds: RefundService,
        push: PushNotifier,
      ) => new ReturnsService(db, ledger, audit, inventory, refunds, push),
      inject: [DRIZZLE, LedgerService, AuditLogger, InventoryService, RefundService, PushNotifier],
    },
    {
      provide: MerchantStatsService,
      useFactory: (db: Database) => new MerchantStatsService(db),
      inject: [DRIZZLE],
    },
    {
      provide: MerchantOrdersService,
      useFactory: (db: Database) => new MerchantOrdersService(db),
      inject: [DRIZZLE],
    },
    {
      provide: AdminOrdersService,
      useFactory: (db: Database, orders: MerchantOrdersService) =>
        new AdminOrdersService(db, orders),
      inject: [DRIZZLE, MerchantOrdersService],
    },
    {
      provide: MerchantPlansService,
      useFactory: (db: Database, orders: MerchantOrdersService) =>
        new MerchantPlansService(db, orders),
      inject: [DRIZZLE, MerchantOrdersService],
    },
    {
      provide: MerchantReturnsService,
      useFactory: (db: Database) => new MerchantReturnsService(db),
      inject: [DRIZZLE],
    },
    {
      provide: CustomerReturnsService,
      useFactory: (db: Database) => new CustomerReturnsService(db),
      inject: [DRIZZLE],
    },
    {
      provide: CollectionsNotifierService,
      useFactory: (
        plans: CustomerPlansService,
        customers: CustomersService,
        notifications: NotificationService,
      ) => new CollectionsNotifierService(plans, customers, notifications),
      inject: [CustomerPlansService, CustomersService, NotificationService],
    },
    {
      provide: CollectionsService,
      useFactory: (
        db: Database,
        audit: AuditLogger,
        plans: CustomerPlansService,
        stageNotifier: CollectionsNotifierService,
      ) => new CollectionsService(db, audit, plans, stageNotifier),
      inject: [DRIZZLE, AuditLogger, CustomerPlansService, CollectionsNotifierService],
    },
    {
      provide: CustomerPlansService,
      useFactory: (
        db: Database,
        audit: AuditLogger,
        payouts: PayoutRecorder,
        reserves: ReserveReleaseService,
        defaults: DefaultService,
        cashLedger: PlanCashLedger,
        refunds: RefundService,
      ) =>
        new CustomerPlansService(
          db,
          audit,
          undefined,
          payouts,
          reserves,
          defaults,
          cashLedger,
          refunds,
        ),
      inject: [
        DRIZZLE,
        AuditLogger,
        PayoutRecorder,
        ReserveReleaseService,
        DefaultService,
        PlanCashLedger,
        RefundService,
      ],
    },
    { provide: EventBus, useFactory: () => new EventBus() },
    {
      provide: RedisLock,
      useFactory: (redis: Redis) => new RedisLock(redis),
      inject: [REDIS],
    },
    {
      provide: ScheduleStateService,
      useFactory: (db: Database, audit: AuditLogger, lock: RedisLock, bus: EventBus) =>
        new ScheduleStateService(db, audit, lock, bus),
      inject: [DRIZZLE, AuditLogger, RedisLock, EventBus],
    },
    {
      provide: AttemptRepository,
      useFactory: (db: Database) => new AttemptRepository(db),
      inject: [DRIZZLE],
    },
    {
      provide: PaystackClient,
      useFactory: (config: ConfigService<Env, true>) =>
        new PaystackClient({
          // Empty key in dev → a placeholder so boot works; real calls 401 until set.
          secretKey: config.get('PAYSTACK_SECRET_KEY', { infer: true }) || 'sk_test_unset',
          baseUrl: config.get('PAYSTACK_BASE_URL', { infer: true }),
          standInEmailDomain: config.get('PAYSTACK_STANDIN_EMAIL_DOMAIN', { infer: true }),
        }),
      inject: [ConfigService],
    },
    {
      provide: BullMqRetryScheduler,
      useFactory: (config: ConfigService<Env, true>) => new BullMqRetryScheduler(config),
      inject: [ConfigService],
    },
    {
      provide: ChargeReceiptService,
      useFactory: (
        plans: CustomerPlansService,
        customers: CustomersService,
        notifications: NotificationService,
      ) => new ChargeReceiptService(plans, customers, notifications),
      inject: [CustomerPlansService, CustomersService, NotificationService],
    },
    {
      provide: TelcoHealthMonitor,
      useFactory: (redis: Redis) => new TelcoHealthMonitor(new RedisTelcoHealthStore(redis)),
      inject: [REDIS],
    },
    {
      provide: CardAuthorizationService,
      useFactory: (db: Database) => new CardAuthorizationService(db),
      inject: [DRIZZLE],
    },
    {
      provide: DeclineReasonReport,
      useFactory: (db: Database) => new DeclineReasonReport(db),
      inject: [DRIZZLE],
    },
    {
      provide: SellersOwingReport,
      useFactory: (db: Database) => new SellersOwingReport(db),
      inject: [DRIZZLE],
    },
    {
      provide: PaymentService,
      useFactory: (
        plans: CustomerPlansService,
        scheduleState: ScheduleStateService,
        attempts: AttemptRepository,
        paystack: PaystackClient,
        retryScheduler: BullMqRetryScheduler,
        receipts: ChargeReceiptService,
        telco: TelcoHealthMonitor,
        lock: RedisLock,
        cards: CardAuthorizationService,
        customers: CustomersService,
      ) =>
        new PaymentService(
          plans,
          scheduleState,
          attempts,
          paystack,
          retryScheduler,
          receipts,
          telco,
          lock,
          cards,
          customers,
        ),
      inject: [
        CustomerPlansService,
        ScheduleStateService,
        AttemptRepository,
        PaystackClient,
        BullMqRetryScheduler,
        ChargeReceiptService,
        TelcoHealthMonitor,
        RedisLock,
        CardAuthorizationService,
        CustomersService,
      ],
    },
    {
      provide: IdempotencyService,
      useFactory: (db: Database) => new IdempotencyService(new DrizzleIdempotencyStore(db)),
      inject: [DRIZZLE],
    },
    {
      provide: StuckScheduleRunner,
      useFactory: (db: Database, attempts: AttemptRepository, payments: PaymentService) =>
        new StuckScheduleRunner(db, attempts, payments, {
          stuck: (detail) => captureAlert('installment stuck in processing', 'error', detail),
        }),
      inject: [DRIZZLE, AttemptRepository, PaymentService],
    },
    {
      provide: DebitRunner,
      useFactory: (
        plans: CustomerPlansService,
        customers: CustomersService,
        payments: PaymentService,
        cards: CardAuthorizationService,
        attempts: AttemptRepository,
      ) => new DebitRunner(plans, customers, payments, cards, attempts),
      inject: [
        CustomerPlansService,
        CustomersService,
        PaymentService,
        CardAuthorizationService,
        AttemptRepository,
      ],
    },
    {
      provide: VerifyRunner,
      useFactory: (attempts: AttemptRepository, payments: PaymentService) =>
        new VerifyRunner(attempts, payments),
      inject: [AttemptRepository, PaymentService],
    },
    {
      provide: NotificationService,
      // The push notifier is the fourth argument, not a replacement for the
      // SMS sender: every template it renders is a money notice, so the SMS
      // goes regardless and the push is the tappable copy for whoever has the
      // app installed.
      useFactory: (
        db: Database,
        sms: SmsSender,
        config: ConfigService<Env, true>,
        push: PushNotifier,
      ) => new NotificationService(db, sms, config.get('SMS_SENDER_ID', { infer: true }), push),
      inject: [DRIZZLE, SMS_SENDER, ConfigService, PushNotifier],
    },
    {
      provide: PaymentLinkDispatcher,
      useFactory: (
        plans: CustomerPlansService,
        customers: CustomersService,
        attempts: AttemptRepository,
        notifications: NotificationService,
        paystack: PaystackClient,
      ) => new PaymentLinkDispatcher(plans, customers, attempts, notifications, paystack),
      inject: [
        CustomerPlansService,
        CustomersService,
        AttemptRepository,
        NotificationService,
        PaystackClient,
      ],
    },
    {
      provide: ReminderRunner,
      useFactory: (
        plans: CustomerPlansService,
        customers: CustomersService,
        notifications: NotificationService,
        cards: CardAuthorizationService,
      ) => new ReminderRunner(plans, customers, notifications, cards),
      inject: [
        CustomerPlansService,
        CustomersService,
        NotificationService,
        CardAuthorizationService,
      ],
    },
    {
      provide: OrderPaymentService,
      useFactory: (db: Database, orders: OrdersService, paystack: PaystackClient) =>
        new OrderPaymentService(db, orders, paystack),
      inject: [DRIZZLE, OrdersService, PaystackClient],
    },
    {
      provide: WebhookService,
      useFactory: (
        db: Database,
        paystack: PaystackClient,
        attempts: AttemptRepository,
        plans: CustomerPlansService,
        scheduleState: ScheduleStateService,
        payments: PaymentService,
        settlements: SettlementService,
        refunds: RefundService,
        orderPayments: OrderPaymentService,
        cards: CardAuthorizationService,
      ) =>
        // Share PaymentService's failure pipeline so a webhook-delivered
        // decline runs the same retry ladder as a synchronous one.
        new WebhookService(
          db,
          paystack,
          attempts,
          plans,
          scheduleState,
          payments.failureEscalator,
          { unhandled: (detail) => captureAlert('paystack webhook not applied', 'error', detail) },
          // Lets transfer.* events settle or reverse the matching payout.
          settlements,
          // ...and refund.* events discharge the customer's refund.
          refunds,
          // A charge.success matching no installment attempt may be a customer
          // paying for an order; those carry their reference on the order row.
          orderPayments,
          // A card paid on a hosted page only ever surfaces here, so this is
          // where the reusable authorization is kept.
          cards,
        ),
      inject: [
        DRIZZLE,
        PaystackClient,
        AttemptRepository,
        CustomerPlansService,
        ScheduleStateService,
        PaymentService,
        SettlementService,
        RefundService,
        OrderPaymentService,
        CardAuthorizationService,
      ],
    },
    {
      provide: AuthService,
      useFactory: (
        users: UsersService,
        passwords: PasswordService,
        jwt: JwtService,
        otp: OtpService,
        sms: SmsSender,
        config: ConfigService<Env, true>,
        customers: CustomersService,
        merchants: MerchantsService,
        stores: StoresService,
        payoutAccount: PayoutAccountService,
        totpCipher: TotpCipher | null,
      ) =>
        new AuthService({
          users,
          passwords,
          jwt,
          otp,
          sms,
          smsSenderId: config.get('SMS_SENDER_ID', { infer: true }),
          ...(totpCipher ? { totpCipher } : {}),
          // Customer self-signup creates the domain record alongside the login.
          customers,
          // And merchant self-signup creates the business alongside it.
          merchants,
          // Composed here rather than injected into core: stores live in
          // @installment/commerce, which depends on core, so core takes a
          // callback and never learns what a store is.
          assertShopCategory: (slug) => stores.assertCategory(slug),
          provisionStore: ({ merchantId, shopName, categorySlug, city, region }) =>
            provisionStore(
              stores,
              { merchantId, shopName, categorySlug, city, region },
              {
                actorId: SYSTEM_ACTORS.SYSTEM,
                actorType: 'system',
              },
            ),
          // Same reasoning, one step further: this is the only part of signup
          // that talks to Paystack, and composing it here keeps that dependency
          // out of every AuthService fixture.
          setMobileMoneyPayout: async ({ merchantId, momoNumber, momoProvider }) => {
            await payoutAccount.setMobileMoney(
              merchantId,
              { momo_number: momoNumber, momo_provider: momoProvider },
              { actorId: merchantId, actorType: 'merchant' },
            );
          },
        }),
      inject: [
        UsersService,
        PasswordService,
        JwtService,
        OtpService,
        SMS_SENDER,
        ConfigService,
        CustomersService,
        MerchantsService,
        StoresService,
        PayoutAccountService,
        TOTP_CIPHER,
      ],
    },
  ],
  exports: [
    CREDIT_POLICY,
    OpsMetricsService,
    AuditLogger,
    PasswordService,
    JwtService,
    OtpService,
    UsersService,
    AuthService,
    MerchantsService,
    MerchantKycService,
    PushNotifier,
    PayoutAccountService,
    StoresService,
    CategoriesService,
    ProductsService,
    InventoryService,
    AddressesService,
    CartService,
    OrdersService,
    OrderPaymentService,
    MediaService,
    STORAGE_DRIVER,
    UploadsService,
    LocalMediaConfig,
    StorefrontService,
    FulfilmentService,
    WishlistService,
    ReviewsService,
    DevicesService,
    CheckoutDecisionService,
    PlanQuoteService,
    CustomerCreditService,
    InstallmentsFeedService,
    LateFeeService,
    CustomersService,
    EmployersService,
    CustomerEmploymentService,
    PlanTemplatesService,
    ApplicationsService,
    ScoringService,
    RulesetLoader,
    CustomerPlansService,
    LedgerService,
    LedgerIntegrityService,
    PayoutRecorder,
    ReserveReleaseService,
    DefaultService,
    SettlementService,
    ReconciliationService,
    RefundService,
    MerchantDashboardService,
    MerchantStatsService,
    MerchantOrdersService,
    AdminOrdersService,
    AdminCatalogService,
    MerchantPlansService,
    CustomerReturnsService,
    MerchantReturnsService,
    ReturnsService,
    CollectionsService,
    PaymentService,
    IdempotencyService,
    StuckScheduleRunner,
    DebitRunner,
    VerifyRunner,
    NotificationService,
    PaymentLinkDispatcher,
    CardAuthorizationService,
    ReminderRunner,
    TelcoHealthMonitor,
    DeclineReasonReport,
    SellersOwingReport,
    WebhookService,
  ],
})
export class CoreModule {}
