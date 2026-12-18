import type { LayoutAlternative } from '@/lib/api/types';
import { content, fmt } from '@/lib/content';
import { formatArea, formatNumber } from '@/lib/format';

/**
 * 배치안 한 개의 표시 값 — 결과 리포트의 '주차 배치 결과' 카드와 토지이용계획 표의 '출입구 계획' 줄이 함께 씁니다.
 * BE metrics 키: usable_area_m2 · parking_area_m2 · stall_area_m2 · efficiency_percent(= 구획 면적 ÷ 가용 면적 × 100)
 * · area_per_stall_m2(없을 수 있음) · aisle_width_m · gate_width_m · stall_width_m · stall_length_m
 */

/** 'ALT_A' → 'A' (모르는 모양이면 그대로) */
export function altLetter(code: string): string {
  return code.replace(/^ALT_/, '') || code;
}

/** 'PERPENDICULAR_90' → '직각 주차' */
export function angleLabel(angle: string): string {
  return (content.site.layout.angles as Record<string, string>)[angle] ?? angle;
}

/**
 * BE constraint_reasons 목록 → 한글 문장 목록.
 * `LIMIT_SITE_WIDTH_NARROW:PERPENDICULAR_90` 처럼 주차 방식이 붙은 코드는 같은 사유끼리 한 줄로 묶어
 * 영어 내부 코드가 화면에 노출되지 않게 합니다.
 */
export function formatConstraintReasons(codes: readonly string[]): string[] {
  const dict = content.site.layout.constraintReasons as Record<string, string>;
  const angles = content.site.layout.angles as Record<string, string>;
  const grouped = new Map<string, string[]>();

  for (const raw of codes) {
    const idx = raw.indexOf(':');
    if (idx <= 0) continue;
    const base = raw.slice(0, idx);
    const suffix = raw.slice(idx + 1);
    if (!Object.hasOwn(angles, suffix)) continue;
    const list = grouped.get(base) ?? [];
    if (!list.includes(angles[suffix])) list.push(angles[suffix]);
    grouped.set(base, list);
  }

  const emitted = new Set<string>();
  const out: string[] = [];
  for (const raw of codes) {
    const idx = raw.indexOf(':');
    const base = idx > 0 && Object.hasOwn(angles, raw.slice(idx + 1)) ? raw.slice(0, idx) : raw;
    if (emitted.has(base)) continue;
    emitted.add(base);
    const baseText = dict[base] ?? base;
    const angleList = grouped.get(base);
    out.push(
      angleList && angleList.length > 0
        ? fmt(content.report.layout.reasonWithAngles, { base: baseText, angles: angleList.join(' · ') })
        : baseText,
    );
  }
  return out;
}

/**
 * 출입구 — 개수는 레이어의 출입구 점(없으면 개구부 선)을 셉니다 (둘 다 없으면 폭 값이 있을 때 1개소).
 * 보통은 1개소이고, 건물로 대지가 나뉘면(SITE_SPLIT_BY_BUILDINGS) BE 가 영역마다 하나씩 MultiPoint 로 주고 어댑터가 점마다 feature 로 나눕니다.
 * BE metrics 에는 출입구 수가 없어 도형에서만 셉니다.
 */
export function gateInfo(alt: Pick<LayoutAlternative, 'layers' | 'metrics'>): { count: number; widthM: number | null } {
  const width = alt.metrics.gate_width_m;
  const widthM = typeof width === 'number' && Number.isFinite(width) ? width : null;
  const points = alt.layers.features.filter((f) => f.properties.layer === 'gate').length;
  const openings = alt.layers.features.filter((f) => f.properties.layer === 'gate_opening').length;
  const count = points || openings || (widthM !== null ? 1 : 0);
  return { count, widthM };
}

/** 토지이용계획 표의 '출입구 계획': '1개소 · 폭 6 m' */
export function gatePlanText(alt: Pick<LayoutAlternative, 'layers' | 'metrics'>): string | null {
  const g = gateInfo(alt);
  if (g.count === 0) return null;
  const t = content.report.landUse;
  return g.widthM !== null ? fmt(t.gatePlan, { n: g.count, width: formatNumber(g.widthM) }) : fmt(t.gatePlanNoWidth, { n: g.count });
}

/** 주차 효율 '41.5' (%) — 없으면 null */
export function efficiencyText(alt: Pick<LayoutAlternative, 'metrics'>): string | null {
  const e = alt.metrics.efficiency_percent;
  return typeof e === 'number' && Number.isFinite(e) ? formatNumber(e, 1) : null;
}

export interface MetricRow {
  key: 'usable' | 'parking' | 'perStall' | 'aisle' | 'gate' | 'stallSize';
  label: string;
  value: string;
}

function m2(n: number): string {
  return fmt(content.report.layout.metrics.areaValue, { n: formatArea(n) });
}

function meters(n: number): string {
  return fmt(content.report.layout.metrics.lengthValue, { n: formatNumber(n) });
}

/** 지표 줄: 가용 면적 · 주차 면적 · 1대당 면적(있을 때) · 차로 폭 · 출입구 · 주차구획 크기 — 값이 없는 줄은 뺍니다 */
export function layoutMetricRows(alt: Pick<LayoutAlternative, 'layers' | 'metrics'>): MetricRow[] {
  const t = content.report.layout.metrics;
  const m = alt.metrics;
  const rows: MetricRow[] = [];
  const has = (k: string) => typeof m[k] === 'number' && Number.isFinite(m[k]);
  if (has('usable_area_m2')) rows.push({ key: 'usable', label: t.usable, value: m2(m.usable_area_m2) });
  if (has('parking_area_m2')) rows.push({ key: 'parking', label: t.parking, value: m2(m.parking_area_m2) });
  if (has('area_per_stall_m2')) rows.push({ key: 'perStall', label: t.perStall, value: m2(m.area_per_stall_m2) });
  if (has('aisle_width_m')) rows.push({ key: 'aisle', label: t.aisle, value: meters(m.aisle_width_m) });
  const g = gateInfo(alt);
  if (g.count > 0) {
    const value =
      g.widthM !== null ? fmt(t.gateValue, { n: g.count, width: formatNumber(g.widthM) }) : fmt(t.gateValueNoWidth, { n: g.count });
    rows.push({ key: 'gate', label: t.gate, value });
  }
  if (has('stall_width_m') && has('stall_length_m')) {
    const value = fmt(t.stallSizeValue, { w: formatNumber(m.stall_width_m), l: formatNumber(m.stall_length_m) });
    rows.push({ key: 'stallSize', label: t.stallSize, value });
  }
  return rows;
}
