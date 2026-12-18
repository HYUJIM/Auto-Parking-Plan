import { describe, expect, it } from 'vitest';
import type { RuleItem, RuleReview } from '@/lib/api/types';
import { basisLine, ruleOutcome, summarizeOutcomes } from './ruleOutcome';

function item(id: string, status: RuleItem['status'], basis: RuleItem['basis'] = []): RuleItem {
  return {
    id,
    title: id,
    status,
    reasonCode: null,
    criteria: null,
    referenceValue: null,
    uses: null,
    table: null,
    explanation: [],
    summary: null,
    basis,
  };
}

const node = (documentTitle: string, articleLabel: string | null) => ({
  layer: 'L1_NATIONAL',
  documentTitle,
  articleLabel,
  effectiveFrom: null,
  quote: null,
  url: null,
  ruleId: null,
});

describe('ruleOutcome', () => {
  it('maps statuses to pass / conditional / check', () => {
    expect(ruleOutcome(item('BUILDING_COVERAGE', 'REVIEWABLE'), { noLayout: false })).toBe('pass');
    expect(ruleOutcome(item('ZONING_USE', 'CONDITIONAL'), { noLayout: false })).toBe('conditional');
    expect(ruleOutcome(item('PARKING_REQUIREMENT', 'MANUAL_CHECK'), { noLayout: true })).toBe('check');
  });

  it('fails stall and aisle rules only when the simulation found no layout', () => {
    expect(ruleOutcome(item('PARKING_STALL_SIZE', 'REVIEWABLE'), { noLayout: true })).toBe('fail');
    expect(ruleOutcome(item('DRIVE_AISLE_WIDTH', 'REVIEWABLE'), { noLayout: true })).toBe('fail');
    expect(ruleOutcome(item('DRIVE_AISLE_WIDTH', 'REVIEWABLE'), { noLayout: false })).toBe('pass');
    expect(ruleOutcome(item('FLOOR_AREA_RATIO', 'REVIEWABLE'), { noLayout: true })).toBe('pass');
  });

  it('counts outcomes', () => {
    const review = {
      items: [
        item('ZONING_USE', 'CONDITIONAL'),
        item('BUILDING_COVERAGE', 'REVIEWABLE'),
        item('FLOOR_AREA_RATIO', 'REVIEWABLE'),
        item('PARKING_REQUIREMENT', 'MANUAL_CHECK'),
        item('PARKING_STALL_SIZE', 'REVIEWABLE'),
        item('DRIVE_AISLE_WIDTH', 'REVIEWABLE'),
      ],
    } as RuleReview;
    expect(summarizeOutcomes(review, { noLayout: false })).toEqual({ total: 6, pass: 4, conditional: 1, check: 1, fail: 0 });
    expect(summarizeOutcomes(review, { noLayout: true })).toEqual({ total: 6, pass: 2, conditional: 1, check: 1, fail: 2 });
  });
});

describe('basisLine', () => {
  it('uses the lowest basis document with its article', () => {
    expect(basisLine({ basis: [node('국토계획법', '제77조'), node('대구광역시 도시계획 조례', '제50조')] })).toBe(
      '대구광역시 도시계획 조례 제50조',
    );
    expect(basisLine({ basis: [node('주차장법 시행규칙', null)] })).toBe('주차장법 시행규칙');
    expect(basisLine({ basis: [] })).toBeNull();
  });

  it('drops bracketed data notes from the article label', () => {
    expect(basisLine({ basis: [node('주차장법 시행규칙', '제3조제1항제1호 [표 이미지 전사본 · 대조: 검수]')] })).toBe(
      '주차장법 시행규칙 제3조제1항제1호',
    );
  });
});
