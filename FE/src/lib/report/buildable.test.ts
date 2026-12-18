import { describe, expect, it } from 'vitest';
import type { RuleItem, RuleReview, RuleUse } from '@/lib/api/types';
import { buildableScale, floorCapFrom, floorBands } from './buildable';

function rule(id: string, over: Partial<RuleItem> = {}): RuleItem {
  return {
    id,
    title: id,
    status: 'REVIEWABLE',
    reasonCode: null,
    criteria: null,
    referenceValue: null,
    uses: null,
    table: null,
    explanation: [],
    summary: null,
    basis: [],
    ...over,
  };
}

function u(name: string, status: RuleUse['status'] = 'REVIEWABLE', conditionNote: string | null = null): RuleUse {
  return { name, group: '기타', status, conditionNote };
}

const LOW_RISE_QUOTE = '1. 건축할 수 있는 건축물[4층 이하(단지형 다세대주택인 경우에는 5층 이하를 말하며 …)의 건축물만 해당한다.';

function review(opts: {
  site?: number;
  coverage?: number;
  far?: number;
  uses?: RuleUse[];
  quote?: string | null;
  supported?: boolean;
}): RuleReview {
  const site = opts.site ?? 250.3;
  const cov = opts.coverage ?? 60;
  const far = opts.far ?? 200;
  return {
    reviewId: 'r',
    supported: opts.supported ?? true,
    asOfDate: '2026-12-17',
    parcel: {
      pnu: '2726010200110200004',
      roadAddress: null,
      jibunAddress: null,
      areaM2: site,
      landCategory: '대',
      landUses: null,
      polygon: [],
      displayShift: null,
    },
    items: [
      rule('ZONING_USE', {
        criteria: '제1종일반주거지역 안에서 건축할 수 있는 건축물',
        uses: opts.uses ?? [
          u('단독주택'),
          u('공동주택', 'CONDITIONAL', '공동주택(아파트를 제외한다)'),
          u('제1종 근린생활시설'),
          u('업무시설 중 오피스텔', 'MANUAL_CHECK'),
        ],
        basis:
          opts.quote === null
            ? []
            : [
                {
                  layer: 'L1_NATIONAL',
                  documentTitle: '시행령',
                  articleLabel: '별표4',
                  effectiveFrom: null,
                  quote: opts.quote ?? LOW_RISE_QUOTE,
                  url: null,
                  ruleId: null,
                },
              ],
      }),
      rule('BUILDING_COVERAGE', {
        criteria: `${cov}% 이하`,
        referenceValue: { label: '최대 건축면적 참고값', value: +((site * cov) / 100).toFixed(2), unit: '㎡', formula: '' },
      }),
      rule('FLOOR_AREA_RATIO', {
        criteria: `${far}% 이하`,
        referenceValue: { label: '최대 연면적 참고값', value: +((site * far) / 100).toFixed(2), unit: '㎡', formula: '' },
      }),
    ],
    manual: [],
    dataNotices: [],
    disclaimer: '',
  };
}

describe('floorCapFrom', () => {
  it('근거 조문의 첫 "N층 이하"를 읽는다', () => {
    expect(floorCapFrom(review({}).items[0])).toBe(4);
  });
  it('없으면 null', () => {
    expect(floorCapFrom(review({ quote: null }).items[0])).toBeNull();
    expect(floorCapFrom(undefined)).toBeNull();
  });
});

describe('buildableScale', () => {
  it('만촌동 1020-4 (1종일반 · 60% · 200%) → 4층 · 연면적 약 500㎡ · 1층 상가 + 2~4층 다세대주택', () => {
    const b = buildableScale(review({}))!;
    expect(b.floors).toBe(4);
    expect(b.floorCap).toBe(4);
    expect(b.floorAreaM2).toBeCloseTo(500.6, 1);
    expect(b.perFloorM2).toBeCloseTo(125.15, 1);
    expect(b.coveragePercent).toBe(60);
    expect(b.farPercent).toBe(200);
    expect(floorBands(b.stack)).toEqual([
      { from: 1, to: 1, use: 'retail' },
      { from: 2, to: 4, use: 'multiplex' },
    ]);
  });

  it('층수 제한이 용적률보다 먼저 걸리면 연면적이 그만큼 줄어든다', () => {
    const b = buildableScale(review({ coverage: 50, far: 300 }))!;
    expect(b.floors).toBe(4);
    expect(b.floorAreaM2).toBeCloseTo(4 * 125.15, 1);
  });

  it('층수 제한이 없고 아파트가 허용되면 주택 5개 층 이상은 아파트', () => {
    const b = buildableScale(review({ coverage: 50, far: 250, quote: null, uses: [u('공동주택'), u('제2종 근린생활시설')] }))!;
    expect(b.floors).toBe(5);
    expect(floorBands(b.stack)).toEqual([
      { from: 1, to: 1, use: 'retail' },
      { from: 2, to: 5, use: 'multiplex' },
    ]);
    const tall = buildableScale(review({ coverage: 40, far: 300, quote: null, uses: [u('공동주택'), u('제2종 근린생활시설')] }))!;
    expect(tall.floors).toBe(8);
    expect(floorBands(tall.stack)[1].use).toBe('apartment');
  });

  it('주택 바닥면적이 660㎡를 넘으면 연립주택', () => {
    const b = buildableScale(review({ site: 600, coverage: 60, far: 200 }))!;
    expect(b.floors).toBe(4);
    expect(floorBands(b.stack)[1].use).toBe('rowhouse');
  });

  it('상가만 되면 전 층 상가, 별도 확인 용도는 쓰지 않는다', () => {
    const b = buildableScale(review({ uses: [u('제1종 근린생활시설'), u('공동주택', 'MANUAL_CHECK')] }))!;
    expect(floorBands(b.stack)).toEqual([{ from: 1, to: 4, use: 'retail' }]);
  });

  it('참고값이 없거나 시범 지역 밖이면 null', () => {
    const r = review({});
    r.items = r.items.filter((i) => i.id !== 'FLOOR_AREA_RATIO');
    expect(buildableScale(r)).toBeNull();
    expect(buildableScale(review({ supported: false }))).toBeNull();
    expect(buildableScale(null)).toBeNull();
  });
});
