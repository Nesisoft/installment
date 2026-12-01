import { describe, expect, it } from 'vitest';
import { LEGAL_DOCUMENTS, type LegalDocument } from '@installment/api-types';
import { LEGAL_DOCUMENT_IDS, LEGAL_REVIEW_NOTES, LEGAL_TEXT } from './documents';

/** Every string a reader sees, with where it is. */
function texts(doc: LegalDocument): { where: string; text: string }[] {
  const out = [
    { where: 'title', text: doc.title },
    { where: 'summary', text: doc.summary },
  ];
  for (const s of doc.sections) {
    out.push({ where: `heading "${s.heading}"`, text: s.heading });
    for (const b of s.blocks) {
      if (b.kind === 'p') out.push({ where: `in "${s.heading}"`, text: b.text });
      else for (const item of b.items) out.push({ where: `list in "${s.heading}"`, text: item });
    }
  }
  return out;
}

it('serves exactly the documents api-types lists', () => {
  expect([...LEGAL_DOCUMENT_IDS].sort()).toEqual([...LEGAL_DOCUMENTS].sort());
});

describe.each(LEGAL_DOCUMENTS)('the %s wording', (id) => {
  const doc = LEGAL_TEXT[id];

  it('is filed under its own id', () => {
    expect(doc.document).toBe(id);
  });

  it('has no empty heading, paragraph, list or item', () => {
    expect(doc.sections.length).toBeGreaterThan(0);
    for (const s of doc.sections) expect(s.blocks.length, s.heading).toBeGreaterThan(0);
    for (const t of texts(doc)) expect(t.text.trim(), t.where).not.toBe('');
    for (const s of doc.sections) {
      for (const b of s.blocks) if (b.kind === 'list') expect(b.items.length).toBeGreaterThan(0);
    }
  });

  // The apps key sections by heading and list points by their text.
  it('repeats no heading, and no point within a list', () => {
    const headings = doc.sections.map((s) => s.heading);
    expect(new Set(headings).size).toBe(headings.length);
    for (const s of doc.sections) {
      for (const b of s.blocks) {
        if (b.kind === 'list') expect(new Set(b.items).size, s.heading).toBe(b.items.length);
      }
    }
  });

  it('spells it "instalment", as CONTRIBUTING.md asks of anything a person reads', () => {
    for (const t of texts(doc)) expect(t.text, t.where).not.toMatch(/installment/i);
  });

  it('dates its wording', () => {
    expect(doc.updated).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(doc.version).not.toBe('');
  });

  /**
   * The switch a lawyer's sign-off flips. A draft says so in the apps and has
   * no date it applies from; wording in force has one, and nothing left on
   * the review list — so nobody can mark text final while it still has an
   * open question against it.
   */
  it('is either a draft, or in force with nothing left to review', () => {
    if (doc.status === 'draft') {
      expect(doc.effective_date).toBeNull();
    } else {
      expect(doc.effective_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(LEGAL_REVIEW_NOTES[id]).toEqual([]);
    }
  });
});
