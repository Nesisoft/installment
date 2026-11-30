import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SupportController } from './support.controller';
import { PUBLIC_KEY } from '../auth/decorators';

describe('GET /storefront/support', () => {
  let app: INestApplication;
  const settings: Record<string, string | undefined> = {
    SUPPORT_PHONE: '+233244123456',
    SUPPORT_WHATSAPP: '+233200000001',
    SUPPORT_EMAIL: undefined,
    SUPPORT_HOURS: 'Mon–Sat, 8am–6pm',
    SELL_SITE_URL: 'https://ejua-sell.onrender.com',
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [SupportController],
      providers: [{ provide: ConfigService, useValue: { get: (k: string) => settings[k] } }],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('answers what is set, and null for what is not', async () => {
    const res = await request(app.getHttpServer()).get('/storefront/support').expect(200);
    expect(res.body).toEqual({
      phone: '+233244123456',
      whatsapp: '+233200000001',
      email: null,
      hours: 'Mon–Sat, 8am–6pm',
      sell_url: 'https://ejua-sell.onrender.com',
    });
  });

  it('is public: a shopper who cannot sign in is who needs it', () => {
    expect(Reflect.getMetadata(PUBLIC_KEY, SupportController.prototype.support as object)).toBe(
      true,
    );
  });
});
