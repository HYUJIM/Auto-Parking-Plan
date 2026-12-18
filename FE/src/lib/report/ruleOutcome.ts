import type { RuleItem, RuleReview } from '@/lib/api/types';

/**
 * 핵심 법규 한 항목의 '통과 여부' — 결과 리포트 둘째 줄(법규 검토 결과)에 보여 줍니다.
 *  - pass: 자동 검토가 되고, 이 화면의 계획(최대 규모 · 배치안)이 그 기준 안에 있음
 *  - conditional: 조건이 붙어 있음 (예: 아파트 제외)
 *  - check: 자동으로 판정하지 않음 — 따로 확인해야 함
 *  - fail: 기준을 맞추는 배치안을 찾지 못함 (주차구획 · 차로 항목, 배치 계산은 했는데 배치안이 0개)
 */
export type RuleOutcome = 'pass' | 'conditional' | 'check' | 'fail';

/** 배치안이 있어야 '충족'이라 할 수 있는 항목 */
const LAYOUT_RULES = new Set(['PARKING_STALL_SIZE', 'DRIVE_AISLE_WIDTH']);

export interface RuleOutcomeInput {
  /** 배치 계산을 했고 배치안이 하나도 없으면 true (계산 전이면 false) */
  noLayout: boolean;
}

export function ruleOutcome(item: RuleItem, { noLayout }: RuleOutcomeInput): RuleOutcome {
  if (item.status === 'MANUAL_CHECK') return 'check';
  if (LAYOUT_RULES.has(item.id) && noLayout) return 'fail';
  if (item.status === 'CONDITIONAL') return 'conditional';
  return 'pass';
}

export interface RuleOutcomeSummary {
  total: number;
  pass: number;
  conditional: number;
  check: number;
  fail: number;
}

export function summarizeOutcomes(review: RuleReview, input: RuleOutcomeInput): RuleOutcomeSummary {
  const sum: RuleOutcomeSummary = { total: review.items.length, pass: 0, conditional: 0, check: 0, fail: 0 };
  for (const item of review.items) sum[ruleOutcome(item, input)] += 1;
  return sum;
}

/** 항목의 근거 법령 한 줄 — 가장 아래 단(조례 · 시행령 쪽) 문서 + 조항. 없으면 null */
export function basisLine(item: Pick<RuleItem, 'basis'>): string | null {
  const node = [...item.basis].reverse().find((b) => b.documentTitle);
  if (!node) return null;
  const article = node.articleLabel ? stripNote(node.articleLabel) : '';
  return article ? `${stripNote(node.documentTitle)} ${article}` : stripNote(node.documentTitle);
}

/** 조항 이름 뒤에 붙은 데이터 작업 메모('[표 이미지 전사본 · 대조: …]')는 화면에 보이지 않게 뺍니다 */
function stripNote(text: string): string {
  return text.replace(/\s*\[[^\]]*\]\s*/g, ' ').trim();
}
