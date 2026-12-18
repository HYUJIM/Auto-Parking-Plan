import type { ReactNode } from 'react';
import type { LandUseRow } from '@/lib/report/landUseRows';
import { relationVariant } from '@/lib/landUse';
import { content } from '@/lib/content';
import { cx } from '@/lib/cx';
import { Badge } from '@/components/Badge';
import { ReportCard } from '@/components/report/ReportCard';
import styles from './LandUseCard.module.css';

/** 한 줄 전체 폭을 쓰는 항목 — 용도지역(여러 지역 병기 가능), 용도지구·구역(배지 목록), 건설 불가 판정 근거 */
function isWideRow(r: LandUseRow): boolean {
  return r.key === 'zoning' || r.key === 'districts' || Boolean(r.highlight);
}

/**
 * '토지이용계획' 항목 그리드 — 대지면적 · 지목 · 용도지역 · 용도지구·구역 · 대지 형상 · 지형 · 토지이용상황 · 인접 도로 · 공시지가 · 출입구 계획.
 * 줄 구성은 lib/report/landUseRows.ts 가 정하고, 여기서는 그리기만 합니다. 건설 불가 판정의 근거가 된 줄은 붉게 강조합니다.
 * 카드 폭이 넓으면 2열로 압축하고(용도지역 · 용도지구·구역 · 판정 근거는 전체 폭), 좁으면 1열로 쌓습니다.
 * 용도지구·구역은 화면에서 관계 배지 목록, 인쇄에서는 '이름(관계) · …' 한 줄 글로 보여 줍니다.
 */
export function LandUseGrid({ rows, fallback }: { rows: LandUseRow[] | null; fallback: ReactNode }) {
  const t = content.report.landUse;
  const none = content.site.rules.none;
  if (!rows) return <>{fallback}</>;
  return (
    <div className={styles.wrap}>
      <dl className={styles.grid}>
        {rows.map((r) => (
          <div
            key={r.key}
            className={cx(styles.cell, isWideRow(r) && styles.wide, r.tags && styles.stacked, r.highlight && styles.highlight)}
          >
            <dt>
              <span>{r.label}</span>
              {r.highlight && <Badge variant="danger">{t.basisMark}</Badge>}
            </dt>
            <dd>
              {r.tags ? (
                <>
                  <ul className={styles.tags}>
                    {r.tags.map((tag, i) => (
                      <li key={`${tag.name}:${i}`} className={cx(styles.tag, tag.adjacent && styles.adjacent)}>
                        <Badge variant={tag.adjacent ? 'neutral' : relationVariant(tag.relation)}>{tag.relation || none}</Badge>
                        <span className={styles.tagName}>{tag.name}</span>
                      </li>
                    ))}
                  </ul>
                  <span className={styles.tagsPrint}>{r.value}</span>
                </>
              ) : (
                <span className={cx(styles.value, r.muted && styles.muted, (r.key === 'area' || r.key === 'landPrice') && 'numeric')}>
                  {r.value}
                </span>
              )}
              {r.sub && <span className={cx(styles.sub, 'numeric')}>{r.sub}</span>}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** 단독 '토지이용계획' 카드 — 현재 리포트에서는 BuildableCard 아래쪽에 LandUseGrid 로 합쳐 표시합니다 */
export function LandUseCard({ rows, fallback }: { rows: LandUseRow[] | null; fallback: ReactNode }) {
  const t = content.report.landUse;
  return (
    <ReportCard title={t.title} desc={t.desc}>
      <LandUseGrid rows={rows} fallback={fallback} />
    </ReportCard>
  );
}
