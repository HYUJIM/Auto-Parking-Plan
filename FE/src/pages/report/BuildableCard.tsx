import { useId, type ReactNode } from 'react';
import type { LayoutAlternative } from '@/lib/api/types';
import type { LandUseRow } from '@/lib/report/landUseRows';
import { floorBands, type Buildable } from '@/lib/report/buildable';
import { content, fmt } from '@/lib/content';
import { formatArea, formatInt } from '@/lib/format';
import { ReportCard } from '@/components/report/ReportCard';
import { ReportNotice } from '@/components/report/ReportNotice';
import { BuildableDiagram } from '@/components/report/BuildableDiagram';
import { LandUseGrid } from './LandUseCard';
import styles from './BuildableCard.module.css';

interface BuildableCardProps {
  /** null 이면 계산할 수 없음 — loading 이면 기다리는 중 */
  scale: Buildable | null;
  loading: boolean;
  /** 지도에 그린(고른) 배치안 — 주차 칸에 대수를 적습니다 */
  alternative: LayoutAlternative | null;
  /** 배치 계산을 마쳤는데 배치안이 없음 */
  noLayout: boolean;
  /** 규모 계산을 기다리는 동안 보여 줄 것 */
  fallback: ReactNode;
  /** 같은 카드 아래쪽에 합쳐 보여 줄 토지이용계획 줄들 (없으면 landUseFallback) */
  landUseRows: LandUseRow[] | null;
  /** 토지이용계획을 기다리거나 불러오지 못했을 때 보여 줄 것 */
  landUseFallback: ReactNode;
}

/**
 * 둘째 줄 왼쪽 '지을 수 있는 최대 규모 · 토지이용계획' — 위쪽은 그 땅에 가장 크게 지을 수 있는 건물 예시
 * (최대 N층 · 연면적 + 층별 용도 + 3D 도식 + 건축면적·연면적·주차 3칸), 아래쪽은 토지이용계획(대지 현황 · 용도지역 · 지정 구역)을
 * 한 카드에 합쳐 보여 줍니다. 규모를 계산할 수 없는 경우에도 아래 토지이용계획은 그대로 표시합니다.
 */
export function BuildableCard({ scale, loading, alternative, noLayout, fallback, landUseRows, landUseFallback }: BuildableCardProps) {
  const t = content.report.buildable;
  const landUse = content.report.landUse;
  const landUseId = useId();
  const headline = scale ? fmt(t.headline, { floors: scale.floors, area: formatArea(scale.floorAreaM2) }) : '';
  const bands = scale
    ? floorBands(scale.stack).map((b) =>
        b.from === b.to
          ? fmt(t.bandOne, { floor: b.from, use: t.uses[b.use] })
          : fmt(t.bandRange, { from: b.from, to: b.to, use: t.uses[b.use] }),
      )
    : [];
  const parking = alternative ? fmt(t.parkingValue, { n: formatInt(alternative.stallCount) }) : noLayout ? t.parkingNone : '—';

  return (
    <ReportCard title={t.title} desc={t.desc} bodyClassName={styles.body}>
      {scale ? (
        <>
          <div className={styles.summary}>
            <p className={styles.headline}>{headline}</p>
            <ul className={styles.bands}>
              {bands.map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
          </div>
          <BuildableDiagram scale={scale} label={fmt(t.diagramLabel, { headline })} />
          <dl className={styles.stats}>
            <Stat label={t.statFootprint} value={`${formatArea(scale.maxFootprintM2)}㎡`} sub={rateText(scale.coveragePercent)} />
            <Stat label={t.statFloorArea} value={`${formatArea(scale.maxFloorAreaM2)}㎡`} sub={rateText(scale.farPercent)} />
            <Stat label={t.statParking} value={parking} />
          </dl>
          <p className={styles.note}>
            {scale.floorCap !== null && <>{fmt(t.capNote, { n: scale.floorCap })} </>}
            {t.note}
          </p>
        </>
      ) : loading ? (
        fallback
      ) : (
        <ReportNotice>{t.unavailable}</ReportNotice>
      )}

      <section className={styles.landUse} aria-labelledby={landUseId}>
        <div className={styles.landUseHead}>
          <h3 id={landUseId} className={styles.landUseTitle}>
            {landUse.title}
          </h3>
          <span className={styles.landUseDesc}>{landUse.desc}</span>
        </div>
        <LandUseGrid rows={landUseRows} fallback={landUseFallback} />
      </section>
    </ReportCard>
  );
}

function rateText(rate: number | null): string | undefined {
  return rate === null ? undefined : fmt(content.report.buildable.statRate, { rate });
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className={styles.stat}>
      <dt>{label}</dt>
      <dd className="numeric">
        {value}
        {sub && <span className={styles.statSub}>{sub}</span>}
      </dd>
    </div>
  );
}
