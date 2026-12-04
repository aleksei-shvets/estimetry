import { describe, expect, it } from 'vitest';
import type { Card } from '../../../src/domain/card/card.js';
import { cardText } from '../../../src/interface/cli/presenters/text/closing-text.js';
import { syntheticCard } from '../../support/cards.js';

const none = { added: 0, deleted: 0 };
const withCode = (lines: Partial<NonNullable<Card['code']>['lines']>): Card => ({
  ...syntheticCard({ id: 'T-5', ratio: 0.5 }),
  code: {
    measuredAt: '2026-12-04T06:37:22.737Z',
    measuredLater: false,
    projects: [{ source: 'commits', truncated: true }],
    lines: { production: { added: 120, deleted: 4 }, tests: none, config: none, docs: none, generatedFiles: 0, binaryFiles: 0, ...lines },
  },
});

describe('card text: code', () => {
  it('names the lines of files cut from the lists apart from the classes', () => {
    expect(cardText(withCode({ unlisted: { added: 4100, deleted: 380 } }))).toMatch(/production \+120 −4, .*, \+4100 −380 unlisted/);
  });

  it('says nothing of unlisted lines when no list was cut', () => {
    expect(cardText(withCode({}))).not.toContain('unlisted');
  });
});
