import { useId, type KeyboardEvent, type ReactNode } from 'react';
import type { DisplayShift, ExistingBuildingsMode, LatLng, LayoutAlternative, ParkingSimulation } from '@/lib/api/types';
import type { AsyncState } from '@/lib/useAsync';
import type { TileProvider } from '@/lib/map/tileSource';
import { describeShift } from '@/lib/map/geo';
import { tileSourceText } from '@/lib/map/tileCopy';
import type { ParkingVerdict } from '@/lib/report/verdict';
import type { LayoutBlocker } from '@/lib/report/pageState';
import { altLetter, angleLabel, efficiencyText, formatConstraintReasons, layoutMetricRows } from '@/lib/report/layoutMetrics';
import { radioKeyTarget } from '@/lib/report/radioKeys';
import {
  buildingNotes,
  buildingOverlay,
  reasonsWithoutNotes,
  type BuildingNote,
  type BuildingOverlay,
} from '@/lib/report/existingBuildings';
import { content, fmt } from '@/lib/content';
import { cx } from '@/lib/cx';
import { formatArea, formatInt } from '@/lib/format';
import { Badge } from '@/components/Badge';
import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { Skeleton } from '@/components/AsyncBlock';
import { ReportCard } from '@/components/report/ReportCard';
import { ErrorNotice, ReportNotice } from '@/components/report/ReportNotice';
import { StaticMap } from '@/components/report/StaticMap';
import { MapAlert, MapBubble, NorthArrow } from '@/components/report/MapOverlays';
import { NotPermittedPanel } from './NotPermittedPanel';
import mapStyles from './ReportMaps.module.css';
import styles from './LayoutCard.module.css';

interface LayoutCardProps {
  address: string;
  polygon: LatLng[];
  /** 위성지도에 맞춰 옮겨 그릴 이동량 */
  shift: DisplayShift | null;
  /** 대지면적 (배치안이 없을 때 지도 말풍선) */
  area: number | null;
  blocker: LayoutBlocker | null;
  /** 판정 (검증된 조건의 배치 계산에서) */
  verdict: ParkingVerdict;
  /** 검증된 조건의 배치 계산 결과 */
  sim: ParkingSimulation | null;
  /** 지도에 그리는 결과 — 참고 배치를 받았으면 그것 */
  shown: ParkingSimulation | null;
  selected: LayoutAlternative | null;
  onSelect: (alt: LayoutAlternative) => void;
  /** 참고 배치(include_unverified) — 주차장 설치 가능 여부 미확인으로 계산하지 않았을 때만 */
  reference: { allowed: boolean; state: AsyncState<ParkingSimulation>; onRequest: () => void };
  /**
   * 기존 건물 유지/철거 가정 — available(기본 계산이 건물 1동 이상을 피함)일 때만 전환 버튼.
   * mode 는 고른 쪽, state 는 철거 가정 계산 (기다리는 동안·실패면 지도는 유지 결과 그대로)
   */
  buildings: {
    available: boolean;
    mode: ExistingBuildingsMode;
    state: AsyncState<ParkingSimulation>;
    onChange: (mode: ExistingBuildingsMode) => void;
    /** 유지 계산에서 배치안이 0개라 철거 가정으로 자동 전환된 상태 */
    autoFallback?: boolean;
  };
  /** 실제로 깔린 타일 공급자 — 카드 아래 출처 문구 */
  provider: TileProvider | null;
  onProvider: (provider: TileProvider) => void;
}

/** 배치안 자리 — BE 는 직각(A) · 평행(B) · 60도(C) 순서로 줍니다. 만들어지지 않은 안은 빈 카드로 남겨 셋을 맞춥니다 */
const SLOTS = ['ALT_A', 'ALT_B', 'ALT_C'] as const;

/**
 * 주차 배치안 비교 — 화면 폭을 꽉 채우는 배치안 카드 3장(각자 대지를 바짝 당긴 위성 지도 · 대수 · 주차 효율 · 지표).
 * 카드를 고르면 그 배치안이 CAD(DXF)·PDF 저장 대상이 됩니다. 위에는 기존 건물 안내와 유지/철거 가정 전환,
 * 아래에는 범례 · 제약 사유 · 지도 출처. 건설 불가 · 계산 전 · 계산 안 함이면 지도 한 장과 그 이유를 나란히 보여 줍니다.
 */
export function LayoutCard({
  address,
  polygon,
  shift,
  area,
  blocker,
  verdict,
  sim,
  shown,
  selected,
  onSelect,
  reference,
  buildings,
  provider,
  onProvider,
}: LayoutCardProps) {
  const t = content.report.layout;
  const notPermitted = !blocker && verdict.kind === 'not_permitted' ? verdict : null;
  const drawn = !blocker && !notPermitted && shown?.simulated ? shown : null;
  const alternatives = drawn?.result?.alternatives ?? [];
  const alt = drawn ? selected : null;
  const overlay = buildingOverlay(drawn);
  const notes = buildingNotes(drawn, alt, { autoFallback: buildings.autoFallback });
  const count = alternatives.length;

  const siteMap = (children?: ReactNode) =>
    polygon.length >= 3 ? (
      <StaticMap
        polygon={polygon}
        shift={shift}
        buildings={overlay?.footprints}
        buildingMode={overlay?.drawAs}
        tone={notPermitted ? 'danger' : 'default'}
        label={fmt(t.mapLabelSite, { address })}
        onProvider={onProvider}
        close
      >
        <NorthArrow />
        {area !== null && <MapBubble>{fmt(content.map.areaLabel, { area: formatArea(area) })}</MapBubble>}
        {children}
      </StaticMap>
    ) : (
      <div className={cx(mapStyles.placeholder, blocker?.kind === 'loading' && mapStyles.loading)} aria-hidden="true" />
    );

  return (
    <ReportCard
      tone="primary"
      title={t.compareTitle}
      desc={count > 0 ? fmt(t.compareDesc, { n: count }) : t.desc}
      aside={
        drawn?.referenceOnly ? (
          <Badge variant="check" icon="alert-circle">
            {t.referenceBadge}
          </Badge>
        ) : undefined
      }
    >
      {drawn && (notes.length > 0 || buildings.available || drawn.referenceOnly) && (
        <div className={styles.toolbar}>
          <BuildingNotes notes={notes} />
          {drawn.referenceOnly && (
            <p className={styles.reference}>
              <Badge variant="check" icon="alert-circle">
                {t.referenceBadge}
              </Badge>
              <span>{drawn.eligibility.reason ?? content.site.layout.referenceOnlyDesc}</span>
            </p>
          )}
          {buildings.available && <BuildingToggle {...buildings} />}
        </div>
      )}

      {blocker ? (
        <Solo map={siteMap()}>
          <Blocker blocker={blocker} />
        </Solo>
      ) : notPermitted ? (
        <Solo map={siteMap(<MapAlert>{content.report.notPermitted.badge}</MapAlert>)}>
          <NotPermittedPanel verdict={notPermitted} />
        </Solo>
      ) : drawn ? (
        count > 0 ? (
          <AlternativeGrid
            alternatives={alternatives}
            selected={alt}
            onSelect={onSelect}
            polygon={polygon}
            shift={shift}
            overlay={overlay}
            address={address}
            onProvider={onProvider}
          />
        ) : (
          <Solo map={siteMap()}>
            <ReportNotice
              title={reasonText('NO_FEASIBLE_LAYOUT')}
              action={
                buildings.available && buildings.mode === 'keep' ? (
                  <Button variant="primary" size="sm" onClick={() => buildings.onChange('ignore')}>
                    {t.tryIgnore}
                  </Button>
                ) : undefined
              }
            >
              {buildings.available && buildings.mode === 'keep' && <p>{t.emptyHint}</p>}
            </ReportNotice>
          </Solo>
        )
      ) : sim && !sim.simulated ? (
        <Solo map={siteMap()}>
          <NotSimulated sim={sim} reference={reference} />
        </Solo>
      ) : (
        <Solo map={siteMap()} />
      )}

      {drawn && (count > 0 || overlay) && <Legend layout={count > 0} building={overlay?.drawAs ?? null} />}
      {drawn && (
        <Reasons
          codes={reasonsWithoutNotes([...drawn.constraintReasons, ...(alt?.constraintReasons ?? [])], notes).filter(
            (c) => count > 0 || c !== 'NO_FEASIBLE_LAYOUT',
          )}
        />
      )}
      {provider && polygon.length >= 3 && (
        <p className={mapStyles.attribution}>
          {tileSourceText(provider)}
          {provider !== 'none' && shift && <> · {fmt(content.map.shiftNote, { dir: describeShift(shift) })}</>}
        </p>
      )}
    </ReportCard>
  );
}

/** 지도 한 장 + 그 옆(좁으면 아래) 안내 */
function Solo({ map, children }: { map: ReactNode; children?: ReactNode }) {
  return (
    <div className={styles.solo}>
      <div className={styles.soloMap}>{map}</div>
      {children && <div className={styles.soloBody}>{children}</div>}
    </div>
  );
}

/**
 * 배치안 카드 3장 — 라디오 그룹(APG): Tab 으로는 고른 카드 하나에만 들어오고 화살표·Home·End 로 옮겨 고릅니다.
 * 만들어지지 않은 안(A·B·C 중 빠진 것)은 고를 수 없는 빈 카드로 자리를 지킵니다.
 */
function AlternativeGrid({
  alternatives,
  selected,
  onSelect,
  polygon,
  shift,
  overlay,
  address,
  onProvider,
}: {
  alternatives: LayoutAlternative[];
  selected: LayoutAlternative | null;
  onSelect: (alt: LayoutAlternative) => void;
  polygon: LatLng[];
  shift: DisplayShift | null;
  overlay: BuildingOverlay | null;
  address: string;
  onProvider: (provider: TileProvider) => void;
}) {
  const t = content.report.layout;
  const labelId = useId();
  const standard = alternatives.every((a) => (SLOTS as readonly string[]).includes(a.code));
  // 모르는 코드가 섞이면 받은 그대로, 아니면 A·B·C 자리에 맞춰 (빠진 안은 빈 카드)
  const slots: (LayoutAlternative | string)[] = standard ? SLOTS.map((s) => alternatives.find((a) => a.code === s) ?? s) : alternatives;
  const choosable = slots.filter((s): s is LayoutAlternative => typeof s !== 'string');
  const focusIndex = Math.max(
    0,
    choosable.findIndex((a) => a.code === selected?.code),
  );

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>, index: number) => {
    const next = radioKeyTarget(e.key, index, choosable.length);
    if (next === null) return;
    e.preventDefault();
    onSelect(choosable[next]);
    e.currentTarget.parentElement?.querySelectorAll<HTMLDivElement>('[role="radio"]')[next]?.focus();
  };

  return (
    <div className={styles.grid} role="radiogroup" aria-labelledby={labelId}>
      <span id={labelId} className={styles.srOnly}>
        {t.alternatives}
      </span>
      {slots.map((s) => {
        if (typeof s === 'string') {
          return (
            <div key={s} className={cx(styles.altCard, styles.altMissing)}>
              <div className={styles.altHead}>
                <span className={styles.altCode}>{altLetter(s)}</span>
                <span className={styles.altTitle}>{fmt(t.missing, { letter: altLetter(s) })}</span>
              </div>
              <div className={styles.missingBody}>
                <Icon name="info" size={18} />
                <p>{t.missingDesc}</p>
              </div>
            </div>
          );
        }
        const i = choosable.indexOf(s);
        const active = s.code === selected?.code;
        return (
          <AltCard
            key={s.code}
            alt={s}
            active={active}
            tabIndex={i === focusIndex ? 0 : -1}
            onSelect={() => onSelect(s)}
            onKeyDown={(e) => onKeyDown(e, i)}
            map={
              <StaticMap
                polygon={polygon}
                shift={shift}
                layout={s.layers}
                buildings={overlay?.footprints}
                buildingMode={overlay?.drawAs}
                label={fmt(t.mapLabel, { address, letter: altLetter(s.code) })}
                onProvider={onProvider}
                close
              >
                <NorthArrow />
              </StaticMap>
            }
          />
        );
      })}
    </div>
  );
}

function AltCard({
  alt,
  active,
  tabIndex,
  onSelect,
  onKeyDown,
  map,
}: {
  alt: LayoutAlternative;
  active: boolean;
  tabIndex: number;
  onSelect: () => void;
  onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => void;
  map: ReactNode;
}) {
  const t = content.report.layout;
  const letter = altLetter(alt.code);
  const efficiency = efficiencyText(alt);
  const rows = layoutMetricRows(alt).filter((r) => r.key === 'usable' || r.key === 'perStall' || r.key === 'aisle' || r.key === 'gate');
  return (
    <div
      role="radio"
      aria-checked={active}
      aria-label={fmt(t.choose, { letter })}
      tabIndex={tabIndex}
      className={cx(styles.altCard, active && styles.altActive, alt.isRecommended && styles.altRecommended)}
      onClick={onSelect}
      onKeyDown={onKeyDown}
    >
      <div className={styles.altHead}>
        <span className={styles.altCode}>{letter}</span>
        <span className={styles.altTitle}>{angleLabel(alt.angle)}</span>
        {alt.isRecommended && (
          <Badge variant="primary" className={styles.altBadge}>
            {t.recommended}
          </Badge>
        )}
      </div>
      {map}
      <div className={styles.altCount}>
        <span className="numeric">
          <strong>{formatInt(alt.stallCount)}</strong>
          {t.stallUnit}
        </span>
        {efficiency && (
          <span className={styles.altEfficiency} title={t.efficiencyHint}>
            {t.efficiency} <span className="numeric">{efficiency}%</span>
          </span>
        )}
      </div>
      {rows.length > 0 && (
        <dl className={styles.metrics}>
          {rows.map((r) => (
            <div key={r.key} className={styles.metric}>
              <dt>{r.label}</dt>
              <dd className="numeric">{r.value}</dd>
            </div>
          ))}
        </dl>
      )}
      <span className={cx(styles.selectedTag, !active && styles.selectedTagIdle)} aria-hidden={!active}>
        <Icon name="check-circle" size={15} />
        {t.selected}
      </span>
    </div>
  );
}

function Blocker({ blocker }: { blocker: LayoutBlocker }) {
  if (blocker.kind === 'loading') {
    return (
      <div className={styles.loading}>
        <ReportNotice tone="loading" title={blocker.text} />
        <Skeleton lines={3} />
      </div>
    );
  }
  if (blocker.kind === 'error') return <ErrorNotice error={blocker.error} onRetry={blocker.onRetry} />;
  return (
    <ReportNotice tone={blocker.tone ?? 'info'} title={blocker.title}>
      <p>{blocker.text}</p>
    </ReportNotice>
  );
}

/** 기존 건물 안내 — 피해 배치(면적·이격) · 철거 가정 · 반영 못함(경고) · 영역마다 출입구. 인쇄에도 남습니다 */
function BuildingNotes({ notes }: { notes: BuildingNote[] }) {
  if (notes.length === 0) return null;
  return (
    <ul className={styles.buildingNotes}>
      {notes.map((n) => (
        <li key={n.text} className={cx(styles.buildingNote, n.tone === 'warning' && styles.buildingNoteWarning)}>
          <Icon name={n.tone === 'warning' ? 'alert-circle' : 'info'} size={15} />
          {n.text}
        </li>
      ))}
    </ul>
  );
}

const BUILDING_MODES: readonly ExistingBuildingsMode[] = ['keep', 'ignore'];

/**
 * 기존 건물 유지 / 철거 가정 — 라디오 그룹(APG, 화살표·Home·End). 고르면 그 조건으로 다시 계산하고(탭 안에서 기억),
 * 계산하는 동안은 지도에 유지 결과를 그대로 두고 '다시 계산하는 중'을 알립니다. 인쇄에서는 빠집니다.
 */
function BuildingToggle({ mode, state, onChange }: LayoutCardProps['buildings']) {
  const t = content.report.layout.buildings;
  const labelId = useId();
  const busy = mode === 'ignore' && state.status === 'loading';
  const label = (m: ExistingBuildingsMode) => (m === 'keep' ? t.keep : t.ignore);

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const next = radioKeyTarget(e.key, index, BUILDING_MODES.length);
    if (next === null) return;
    e.preventDefault();
    onChange(BUILDING_MODES[next]);
    e.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[next]?.focus();
  };

  return (
    <div className={styles.buildingToggle} data-print="hide">
      <div className={styles.buildingToggleRow}>
        <span className={styles.switcherLabel} id={labelId}>
          {t.label}
        </span>
        <div className={styles.segments} role="radiogroup" aria-labelledby={labelId} aria-busy={busy || undefined}>
          {BUILDING_MODES.map((m, i) => {
            const active = m === mode;
            return (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={active}
                tabIndex={active ? 0 : -1}
                className={cx(styles.segment, active && styles.segmentActive)}
                onClick={() => onChange(m)}
                onKeyDown={(e) => onKeyDown(e, i)}
              >
                {label(m)}
              </button>
            );
          })}
        </div>
        <span className={styles.toggleStatus} role="status">
          {busy && (
            <>
              <Icon name="loader" size={13} className={styles.spin} />
              {t.recalculating}
            </>
          )}
        </span>
      </div>
      {mode === 'ignore' && state.status === 'error' && <ErrorNotice error={state.error} onRetry={state.reload} />}
    </div>
  );
}

function reasonText(code: string): string {
  return (content.site.layout.constraintReasons as Record<string, string>)[code] ?? code;
}

/** BE constraint_reasons → 한글 (각도 접미사 포함 코드를 묶어 영어 원문 노출을 막음) */
function Reasons({ codes }: { codes: string[] }) {
  const lines = formatConstraintReasons(codes);
  if (lines.length === 0) return null;
  return (
    <ul className={styles.reasons}>
      {lines.map((text) => (
        <li key={text}>
          <Icon name="info" size={13} />
          {text}
        </li>
      ))}
    </ul>
  );
}

/** 범례 — 배치안 요소(배치안이 있을 때)와 기존 건물(그렸을 때: 유지 = 진한 회색, 철거 가정 = 점선) */
function Legend({ layout, building }: { layout: boolean; building: ExistingBuildingsMode | null }) {
  const l = content.site.layout.legend;
  return (
    <ul className={styles.legend} aria-label={l.title}>
      {layout && (
        <>
          <li>
            <span className={cx(styles.swatch, styles.swatchStall)} />
            {l.stall}
          </li>
          <li>
            <span className={cx(styles.swatch, styles.swatchAisle)} />
            {l.aisle}
          </li>
          <li>
            <span className={cx(styles.swatch, styles.swatchGate)} />
            {l.gate}
          </li>
          <li>
            <span className={cx(styles.swatch, styles.swatchUsable)} />
            {l.usable}
          </li>
        </>
      )}
      {building && (
        <li>
          <span className={cx(styles.swatch, building === 'ignore' ? styles.swatchBuildingDemolished : styles.swatchBuilding)} />
          {building === 'ignore' ? l.buildingDemolished : l.building}
        </li>
      )}
    </ul>
  );
}

/** BE 가 배치를 계산하지 않음 — 메시지 · 이유, 주차장 설치 가능 여부 미확인이면 참고 배치 버튼 */
function NotSimulated({ sim, reference }: { sim: ParkingSimulation; reference: LayoutCardProps['reference'] }) {
  const l = content.site.layout;
  const refData = reference.state.status === 'success' ? reference.state.data : null;
  // 참고 배치도 계산되지 않았으면 그 이유를 보여 주고 버튼은 거둡니다
  const shownSim = refData && !refData.simulated ? refData : sim;
  const showButton = reference.allowed && !refData;
  return (
    <div className={styles.notSimulated}>
      <ReportNotice
        title={l.notSimulated}
        action={
          showButton ? (
            <Button
              variant="secondary"
              size="sm"
              iconLeft="layout-grid"
              loading={reference.state.status === 'loading'}
              onClick={reference.onRequest}
            >
              {l.viewUnverified}
            </Button>
          ) : undefined
        }
      >
        {shownSim.message && <p>{shownSim.message}</p>}
        <Reasons codes={shownSim.constraintReasons} />
        {showButton && <p className={styles.hint}>{content.report.layout.notSimulatedHint}</p>}
      </ReportNotice>
      {reference.state.status === 'error' && <ErrorNotice error={reference.state.error} onRetry={reference.state.reload} />}
    </div>
  );
}
