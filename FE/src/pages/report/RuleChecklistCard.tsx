import { Link } from 'react-router-dom';
import type { IconName } from '@/design/icons';
import type { BadgeVariant } from '@/components/Badge';
import type { ManualCheck, ReviewProgress, RuleItem, RuleReview } from '@/lib/api/types';
import type { ChecklistPhase } from '@/lib/report/pageState';
import { ruleDetailHref } from '@/lib/report/links';
import { reviewProgressText, type VerdictChip } from '@/lib/report/summary';
import { basisLine, ruleOutcome, summarizeOutcomes, type RuleOutcome } from '@/lib/report/ruleOutcome';
import { content, fmt } from '@/lib/content';
import { cx } from '@/lib/cx';
import { Badge } from '@/components/Badge';
import { Icon } from '@/components/Icon';
import { Skeleton } from '@/components/AsyncBlock';
import { ReportCard } from '@/components/report/ReportCard';
import { ErrorNotice, ReportNotice } from '@/components/report/ReportNotice';
import styles from './RuleChecklistCard.module.css';

const OUTCOME_ICON: Record<RuleOutcome, IconName> = {
  pass: 'check-circle',
  conditional: 'alert-circle',
  check: 'info',
  fail: 'alert-circle',
};
const OUTCOME_BADGE: Record<RuleOutcome, BadgeVariant> = {
  pass: 'ok',
  conditional: 'check',
  check: 'manual',
  fail: 'danger',
};
const OUTCOME_ORDER: RuleOutcome[] = ['pass', 'conditional', 'check', 'fail'];

const STEP_ICON: Record<string, IconName> = { done: 'check', running: 'loader', failed: 'alert-circle' };

interface RuleResultCardProps {
  /** 주차장 설치 판단 칩 */
  chip: VerdictChip;
  review: RuleReview | null;
  /** 무엇을 보여 줄지 (lib/report/pageState.ts checklistPhase) */
  phase: ChecklistPhase;
  error: unknown;
  onRetry: () => void;
  progress: ReviewProgress | null;
  /** 배치 계산을 했는데 배치안이 0개 — 주차구획 · 차로 항목을 '미충족'으로 */
  noLayout: boolean;
}

/**
 * 둘째 줄 오른쪽 '법규 검토 결과' — 주차장 설치 판단(BE 판정) + 핵심 법규 항목별 통과 여부(충족 · 조건부 · 확인 필요 · 미충족).
 * 기준 문장과 근거 법령은 셋째 줄 '법적 근거' 카드에, 자동 판정하지 않는 조건은 '추가로 확인할 법규' 카드에 둡니다.
 * 검토 요청이 없을 때(필지 조회 실패 · 대기 필지)는 '검토 중'이라고 하지 않고 그 이유를 보여 줍니다.
 */
export function RuleResultCard({ chip, review, phase, error, onRetry, progress, noLayout }: RuleResultCardProps) {
  const t = content.report.rules;
  return (
    <ReportCard title={t.resultTitle} desc={t.resultDesc} bodyClassName={styles.cardBody}>
      <div className={styles.verdict}>
        <span className={styles.verdictLabel}>
          <Icon name="car" size={18} />
          {t.verdictLabel}
        </span>
        <Badge variant={chip.variant} icon={chip.icon}>
          {chip.label}
        </Badge>
      </div>

      {phase === 'unsupported' ? (
        <ReportNotice tone="warning" title={content.site.unsupported.title}>
          <p>{content.site.unsupported.desc}</p>
        </ReportNotice>
      ) : phase === 'ready' && review ? (
        <Outcomes review={review} noLayout={noLayout} />
      ) : phase === 'error' ? (
        <ErrorNotice error={error} onRetry={onRetry} />
      ) : phase === 'pendingParcel' ? (
        <ReportNotice title={t.pendingParcel} />
      ) : phase === 'notStarted' ? (
        <ReportNotice tone="warning" title={t.notStarted} />
      ) : phase === 'waiting' ? (
        <Skeleton lines={6} />
      ) : (
        <Progress progress={progress} />
      )}
    </ReportCard>
  );
}

function Outcomes({ review, noLayout }: { review: RuleReview; noLayout: boolean }) {
  const t = content.report.rules;
  const sum = summarizeOutcomes(review, { noLayout });
  return (
    <>
      <div className={styles.summary}>
        <p className={styles.summaryHead}>{fmt(t.resultSummary, { total: sum.total, pass: sum.pass })}</p>
        <ul className={styles.counts} aria-label={t.resultTitle}>
          {OUTCOME_ORDER.filter((o) => sum[o] > 0).map((o) => (
            <li key={o} className={cx(styles.count, styles[`o_${o}`])}>
              <Icon name={OUTCOME_ICON[o]} size={14} />
              {t.outcome[o]} <strong className="numeric">{sum[o]}</strong>
            </li>
          ))}
        </ul>
      </div>
      <ul className={styles.outcomes}>
        {review.items.map((item) => {
          const o = ruleOutcome(item, { noLayout });
          return (
            <li key={item.id} className={styles.outcome}>
              <Icon name={OUTCOME_ICON[o]} size={20} className={cx(styles.statusIcon, styles[`o_${o}`])} />
              <span className={styles.outcomeTitle}>{item.title}</span>
              <Badge variant={OUTCOME_BADGE[o]}>{t.outcome[o]}</Badge>
            </li>
          );
        })}
      </ul>
      <p className={styles.note}>{t.outcomeNote}</p>
    </>
  );
}

interface RuleListProps {
  review: RuleReview | null;
  /** 검토를 기다리는 중이면 뼈대를 보여 줍니다 */
  loading: boolean;
  pnu: string;
}

/** 셋째 줄 왼쪽 '법적 근거' — 핵심 법규 항목별 기준 문장 + 근거 법령 + 상세 보기 (2열 타일) */
export function RuleBasisCard({ review, loading, pnu }: RuleListProps) {
  const t = content.report.rules;
  return (
    <ReportCard title={t.basisTitle} desc={t.basisDesc} bodyClassName={styles.cardBody}>
      {review?.supported ? (
        <ul className={styles.basisList}>
          {review.items.map((item) => (
            <BasisTile key={item.id} item={item} href={ruleDetailHref(item.id, pnu, review.reviewId)} />
          ))}
        </ul>
      ) : loading ? (
        <Skeleton lines={6} />
      ) : (
        <ReportNotice title={t.unavailable} />
      )}
      {review && review.items.length + review.manual.length > 0 && (
        <p className={styles.printNote}>{review.manual.length > 0 ? fmt(t.printManual, { n: review.manual.length }) : t.printMore}</p>
      )}
    </ReportCard>
  );
}

/** 셋째 줄 오른쪽 '추가로 확인할 법규' — 자동 판정하지 않는 조건(도로·건축선·높이·추가 규제 등). 왼쪽 '법적 근거' 카드와 높이를 맞춥니다 */
export function ManualChecksCard({ review, loading, pnu }: RuleListProps) {
  const t = content.report.rules;
  const items = review?.supported ? review.manual : [];
  return (
    <ReportCard
      title={t.manualCardTitle}
      desc={review?.supported ? fmt(t.manualCardDesc, { n: items.length }) : undefined}
      bodyClassName={styles.cardBody}
    >
      {review?.supported ? (
        items.length > 0 ? (
          <>
            <ul className={styles.manualList}>
              {items.map((m) => (
                <ManualRow key={m.id} item={m} href={ruleDetailHref(m.id, pnu, review.reviewId)} />
              ))}
            </ul>
            <p className={styles.note}>{t.manualHint}</p>
          </>
        ) : (
          <ReportNotice title={t.manualNone} />
        )
      ) : loading ? (
        <Skeleton lines={4} />
      ) : (
        <ReportNotice title={t.unavailable} />
      )}
    </ReportCard>
  );
}

function DetailLink({ href, title }: { href: string | null; title: string }) {
  if (!href) return null;
  return (
    <Link to={href} className={styles.detail} aria-label={fmt(content.report.rules.detailAria, { title })}>
      {content.report.rules.detail}
      <Icon name="chevron-right" size={14} />
    </Link>
  );
}

function BasisTile({ item, href }: { item: RuleItem; href: string | null }) {
  const basis = basisLine(item);
  return (
    <li className={cx(styles.item, styles.tile, styles.basisTile)}>
      <div className={styles.body}>
        <span className={styles.title}>{item.title}</span>
        {item.criteria && <p className={styles.criteria}>{item.criteria}</p>}
        {basis && (
          <p className={styles.basis}>
            <Icon name="file-text" size={13} />
            {basis}
          </p>
        )}
      </div>
      <DetailLink href={href} title={item.title} />
    </li>
  );
}

function ManualRow({ item, href }: { item: ManualCheck; href: string | null }) {
  return (
    <li className={cx(styles.item, styles.tile)}>
      <Icon name="info" size={18} className={cx(styles.statusIcon, styles.o_check)} />
      <div className={styles.body}>
        <span className={styles.title}>{item.title}</span>
        {item.why && <p className={styles.criteria}>{item.why}</p>}
      </div>
      <DetailLink href={href} title={item.title} />
    </li>
  );
}

/** 검토 폴링 중 — BE 가 알려 주는 단계 목록 (아직 없으면 뼈대) */
function Progress({ progress }: { progress: ReviewProgress | null }) {
  const steps = progress?.steps ?? [];
  return (
    <div className={styles.progress}>
      <ReportNotice tone="loading" title={reviewProgressText(progress)} />
      {steps.length > 0 ? (
        <ol className={styles.steps} aria-label={content.report.rules.progressTitle}>
          {steps.map((s, i) => {
            const icon = STEP_ICON[s.state];
            return (
              <li key={`${s.step}:${i}`} className={cx(styles.step, styles[`p_${s.state}`])}>
                <span className={styles.stepMark} aria-hidden="true">
                  {icon ? <Icon name={icon} size={12} className={s.state === 'running' ? styles.spin : undefined} /> : i + 1}
                </span>
                {s.label}
              </li>
            );
          })}
        </ol>
      ) : (
        <Skeleton lines={6} />
      )}
    </div>
  );
}
