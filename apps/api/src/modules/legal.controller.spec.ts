import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LEGAL_DOCUMENTS, type LegalDocument } from '@installment/api-types';
import { LegalController } from './legal.controller';
import { PUBLIC_KEY } from '../auth/decorators';
import { LEGAL_REVIEW_NOTES } from '../legal/documents';

describe('GET /storefront/legal/:document', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ controllers: [LegalController] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  it.each(LEGAL_DOCUMENTS)('serves %s', async (id) => {
    const res = await request(app.getHttpServer()).get(`/storefront/legal/${id}`).expect(200);
    const doc = res.body as LegalDocument;
    expect(doc.document).toBe(id);
    expect(doc.title).not.toBe('');
    expect(doc.sections.length).toBeGreaterThan(0);
  });

  it('answers 404 for a document it does not have', async () => {
    await request(app.getHttpServer()).get('/storefront/legal/cookies').expect(404);
  });

  it('serves the wording, never the notes kept for the lawyer', async () => {
    for (const id of LEGAL_DOCUMENTS) {
      const res = await request(app.getHttpServer()).get(`/storefront/legal/${id}`).expect(200);
      expect(Object.keys(res.body).sort()).toEqual(
        [
          'document',
          'effective_date',
          'sections',
          'status',
          'summary',
          'title',
          'updated',
          'version',
        ].sort(),
      );
      for (const note of LEGAL_REVIEW_NOTES[id]) {
        expect(JSON.stringify(res.body)).not.toContain(note);
      }
    }
  });

  it('is public: signup links to it before there is an account', () => {
    expect(Reflect.getMetadata(PUBLIC_KEY, LegalController.prototype.document as object)).toBe(
      true,
    );
  });
});
