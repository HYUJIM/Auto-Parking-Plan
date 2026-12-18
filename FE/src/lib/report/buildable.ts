import type { RuleItem, RuleReview, RuleUse } from '@/lib/api/types';

/**
 * '지을 수 있는 최대 규모' — 법규 검토 결과(건폐율·용적률 참고값, 용도지역에서 검토 가능한 용도, 근거 조문의 층수 제한)로
 * 투자 관점에서 가장 크게 지을 수 있는 건물의 예시(층수 · 연면적 · 층별 용도)를 만듭니다.
 *
 * 판정이 아니라 참고 예시입니다. 실제 규모는 높이·일조 사선, 건축선·이격, 용도별 필요 주차대수 등으로 줄 수 있고,
 * 화면은 그 사실을 함께 적습니다. 화면 없이 시험할 수 있도록 순수 함수로 둡니다.
 *
 * 정하는 방법
 *  - 층당 최대 면적 = 건폐율 참고값(최대 건축면적), 전체 최대 면적 = 용적률 참고값(최대 연면적)
 *  - 층수 = ⌈최대 연면적 ÷ 최대 건축면적⌉, 근거 조문에 'N층 이하'가 있으면 N 을 넘지 않게
 *  - 연면적 = min(최대 연면적, 층수 × 최대 건축면적), 층마다 같은 면적으로 나눔
 *  - 용도: 근린생활시설(상가)을 지을 수 있고 2층 이상이면 1층은 상가, 나머지는 주택(없으면 업무·상가)
 *  - 주택 종류(건축법 시행령 별표 1): 주택 층이 5개 이상이고 아파트가 허용되면 아파트,
 *    아니면 주택 바닥면적 합계 660㎡ 이하 다세대주택 · 넘으면 연립주택. 공동주택이 안 되고 단독주택만 되면 단독·다가구주택
 */

export type BuildableUse = 'retail' | 'apartment' | 'rowhouse' | 'multiplex' | 'house' | 'office';

export interface BuildableFloor {
  /** 1부터 */
  floor: number;
  use: BuildableUse;
  areaM2: number;
}

export interface Buildable {
  /** 대지면적 (㎡) — 모르면 null */
  siteAreaM2: number | null;
  /** 최대 건축면적 (건폐율 참고값, ㎡) */
  maxFootprintM2: number;
  /** 최대 연면적 (용적률 참고값, ㎡) */
  maxFloorAreaM2: number;
  /** 건폐율 · 용적률 (%) — 기준 문장에서 읽지 못하면 null */
  coveragePercent: number | null;
  farPercent: number | null;
  /** 근거 조문의 층수 제한 — 없으면 null */
  floorCap: number | null;
  /** 예시 건물 */
  floors: number;
  floorAreaM2: number;
  perFloorM2: number;
  /** 아래층부터 */
  stack: BuildableFloor[];
}

const RATE = /(\d+(?:\.\d+)?)\s*%/;
const FLOOR_CAP = /(\d+)\s*층\s*이하/;
/** 주택 바닥면적 합계가 이를 넘으면 다세대가 아닌 연립주택 (건축법 시행령 별표 1 제2호) */
const MULTIPLEX_MAX_M2 = 660;
/** 주택으로 쓰는 층이 이 이상이면 아파트 (건축법 시행령 별표 1 제2호가목) */
const APARTMENT_MIN_FLOORS = 5;

function item(review: RuleReview, id: string): RuleItem | undefined {
  return review.items.find((i) => i.id === id);
}

function rate(it: RuleItem | undefined): number | null {
  const m = it?.criteria?.match(RATE);
  return m ? Number(m[1]) : null;
}

function refValue(it: RuleItem | undefined): number | null {
  const v = it?.referenceValue?.value;
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;
}

/** 근거 조문(국가 법령 우선)과 기준 문장에서 처음 나오는 'N층 이하' */
export function floorCapFrom(zoning: RuleItem | undefined): number | null {
  if (!zoning) return null;
  const texts = [zoning.criteria, ...zoning.basis.map((b) => b.quote)];
  for (const t of texts) {
    const m = t?.match(FLOOR_CAP);
    if (m) {
      const n = Number(m[1]);
      if (Number.isInteger(n) && n > 0) return n;
    }
  }
  return null;
}

/** 지을 수 있다고 본 용도 (별도 확인 항목은 빼고) */
function allowed(uses: RuleUse[], test: (u: RuleUse) => boolean): RuleUse | undefined {
  return uses.find((u) => u.status !== 'MANUAL_CHECK' && test(u));
}

interface AllowedUses {
  retail: boolean;
  multiFamily: boolean;
  apartment: boolean;
  house: boolean;
  office: boolean;
}

export function allowedUses(zoning: RuleItem | undefined): AllowedUses {
  const uses = zoning?.uses ?? [];
  const multi = allowed(uses, (u) => u.name.includes('공동주택'));
  return {
    retail: Boolean(allowed(uses, (u) => /제[12]종\s*근린생활시설/.test(u.name))),
    multiFamily: Boolean(multi),
    apartment: Boolean(multi) && !/아파트\S*\s*제외/.test(multi?.conditionNote ?? ''),
    house: Boolean(allowed(uses, (u) => u.name.includes('단독주택'))),
    office: Boolean(allowed(uses, (u) => u.name.startsWith('업무시설') && !u.name.includes('오피스텔'))),
  };
}

function housingKind(a: AllowedUses, housingFloors: number, housingAreaM2: number): BuildableUse | null {
  if (a.multiFamily) {
    if (a.apartment && housingFloors >= APARTMENT_MIN_FLOORS) return 'apartment';
    return housingAreaM2 > MULTIPLEX_MAX_M2 ? 'rowhouse' : 'multiplex';
  }
  return a.house ? 'house' : null;
}

export function buildableScale(review: RuleReview | null): Buildable | null {
  if (!review?.supported) return null;
  const coverage = item(review, 'BUILDING_COVERAGE');
  const far = item(review, 'FLOOR_AREA_RATIO');
  const zoning = item(review, 'ZONING_USE');
  const maxFootprintM2 = refValue(coverage);
  const maxFloorAreaM2 = refValue(far);
  if (maxFootprintM2 === null || maxFloorAreaM2 === null) return null;

  const floorCap = floorCapFrom(zoning);
  const ideal = Math.max(1, Math.ceil(maxFloorAreaM2 / maxFootprintM2 - 1e-9));
  const floors = floorCap !== null ? Math.min(floorCap, ideal) : ideal;
  const floorAreaM2 = Math.min(maxFloorAreaM2, floors * maxFootprintM2);
  const perFloorM2 = floorAreaM2 / floors;

  const a = allowedUses(zoning);
  const retailBelow = a.retail && floors >= 2;
  const housingFloors = retailBelow ? floors - 1 : floors;
  const housing = housingKind(a, housingFloors, housingFloors * perFloorM2);
  const upper: BuildableUse = housing ?? (a.office ? 'office' : 'retail');
  const stack: BuildableFloor[] = Array.from({ length: floors }, (_, i) => ({
    floor: i + 1,
    use: i === 0 && retailBelow && upper !== 'retail' ? 'retail' : upper,
    areaM2: perFloorM2,
  }));

  return {
    siteAreaM2: review.parcel.areaM2,
    maxFootprintM2,
    maxFloorAreaM2,
    coveragePercent: rate(coverage),
    farPercent: rate(far),
    floorCap,
    floors,
    floorAreaM2,
    perFloorM2,
    stack,
  };
}

/** 같은 용도가 이어지는 층끼리 묶음 — '1층 상가 · 2~4층 다세대주택' */
export function floorBands(stack: BuildableFloor[]): { from: number; to: number; use: BuildableUse }[] {
  const out: { from: number; to: number; use: BuildableUse }[] = [];
  for (const f of stack) {
    const last = out[out.length - 1];
    if (last && last.use === f.use && last.to === f.floor - 1) last.to = f.floor;
    else out.push({ from: f.floor, to: f.floor, use: f.use });
  }
  return out;
}
