import type { Buildable, BuildableUse } from '@/lib/report/buildable';
import { content, fmt } from '@/lib/content';
import { cx } from '@/lib/cx';
import { formatArea } from '@/lib/format';
import styles from './BuildableDiagram.module.css';

/** 층 높이 (m) — 도식용 */
const FLOOR_H = 3.3;
/** 1m 를 몇 px 로 (등각 투영 전) — 그림 전체는 viewBox 로 늘어납니다 */
const K = 7;
const COS30 = Math.cos(Math.PI / 6);
const SIN30 = 0.5;
/** 층 이름표 자리 */
const LABEL_W = 150;

type Pt = { x: number; y: number };

/** (동 x, 남 y, 높이 z) m → 등각 투영 (px) */
function iso(x: number, y: number, z: number): Pt {
  return { x: (x - y) * COS30 * K, y: (x + y) * SIN30 * K - z * K };
}

function poly(pts: Pt[]): string {
  return pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
}

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  z0: number;
  z1: number;
}

/** 보이는 세 면 (왼쪽 앞 · 오른쪽 앞 · 윗면) */
function faces(b: Box): { left: Pt[]; right: Pt[]; top: Pt[] } {
  return {
    left: [iso(b.x0, b.y1, b.z0), iso(b.x1, b.y1, b.z0), iso(b.x1, b.y1, b.z1), iso(b.x0, b.y1, b.z1)],
    right: [iso(b.x1, b.y0, b.z0), iso(b.x1, b.y1, b.z0), iso(b.x1, b.y1, b.z1), iso(b.x1, b.y0, b.z1)],
    top: [iso(b.x0, b.y0, b.z1), iso(b.x1, b.y0, b.z1), iso(b.x1, b.y1, b.z1), iso(b.x0, b.y1, b.z1)],
  };
}

/** 면 안쪽 창 띠 — 상가는 통유리처럼 높게 */
function windowBand(b: Box, side: 'left' | 'right', use: BuildableUse): Pt[] {
  const h = b.z1 - b.z0;
  const [lo, hi] = use === 'retail' ? [0.12, 0.82] : [0.38, 0.72];
  const za = b.z0 + h * lo;
  const zb = b.z0 + h * hi;
  if (side === 'left') {
    const inset = (b.x1 - b.x0) * 0.08;
    return [iso(b.x0 + inset, b.y1, za), iso(b.x1 - inset, b.y1, za), iso(b.x1 - inset, b.y1, zb), iso(b.x0 + inset, b.y1, zb)];
  }
  const inset = (b.y1 - b.y0) * 0.08;
  return [iso(b.x1, b.y0 + inset, za), iso(b.x1, b.y1 - inset, za), iso(b.x1, b.y1 - inset, zb), iso(b.x1, b.y0 + inset, zb)];
}

interface BuildableDiagramProps {
  scale: Buildable;
  label: string;
}

/**
 * '지을 수 있는 최대 규모'의 입체(등각) 도식 — 대지 판 위에 층마다 같은 바닥면적의 상자를 쌓고,
 * 층별 용도(상가 · 주택 · 업무)를 색으로, 오른쪽에 층 · 용도 · 면적 이름표를 답니다.
 * 층수 제한이 있으면 그 높이에 점선을 긋습니다. 크기는 m 비례(도식이라 높이 3.3m/층).
 */
export function BuildableDiagram({ scale, label }: BuildableDiagramProps) {
  const t = content.report.buildable;
  const site = scale.siteAreaM2 && scale.siteAreaM2 > 0 ? scale.siteAreaM2 : scale.maxFootprintM2 / 0.6;
  // 대지는 가로가 조금 긴 직사각형, 건물은 층 면적의 직사각형으로 대지 뒤쪽 가운데에
  const siteW = Math.sqrt(site) * 1.15;
  const siteD = site / siteW;
  const bw = Math.min(siteW * 0.92, Math.sqrt(scale.perFloorM2) * 1.15);
  const bd = scale.perFloorM2 / bw;
  const bx0 = (siteW - bw) / 2;
  const by0 = Math.max(0.3, (siteD - bd) * 0.3);
  const plate = faces({ x0: 0, y0: 0, x1: siteW, y1: siteD, z0: -0.6, z1: 0 });

  const boxes = scale.stack.map((f) => ({
    f,
    box: { x0: bx0, y0: by0, x1: bx0 + bw, y1: by0 + bd, z0: (f.floor - 1) * FLOOR_H, z1: f.floor * FLOOR_H },
  }));
  const topZ = scale.floors * FLOOR_H;
  const capZ = scale.floorCap !== null ? scale.floorCap * FLOOR_H : null;

  // 이름표: 오른쪽 앞 모서리의 층 가운데에서 오른쪽으로
  const all = [...plate.left, ...plate.right, ...plate.top, ...boxes.flatMap(({ box }) => faces(box).top)];
  const minX = Math.min(...all.map((p) => p.x));
  const maxX = Math.max(...all.map((p) => p.x));
  const minY = Math.min(...all.map((p) => p.y), iso(bx0 + bw, by0, (capZ ?? topZ) + 1.2).y);
  const maxY = Math.max(...all.map((p) => p.y));
  const labelX = maxX + 22;
  const vbX = minX - 10;
  const vbY = minY - 18;
  const vbW = labelX + LABEL_W - vbX;
  const vbH = maxY + 30 - vbY;

  return (
    <figure className={styles.figure}>
      <svg
        viewBox={`${vbX.toFixed(1)} ${vbY.toFixed(1)} ${vbW.toFixed(1)} ${vbH.toFixed(1)}`}
        className={styles.svg}
        role="img"
        aria-label={label}
      >
        {/* 대지 판 */}
        <polygon className={styles.plateSide} points={poly(plate.left)} />
        <polygon className={styles.plateSide} points={poly(plate.right)} />
        <polygon className={styles.plateTop} points={poly(plate.top)} />
        {/* 건물 그림자 */}
        <polygon
          className={styles.shadow}
          points={poly([
            iso(bx0, by0 + bd, 0),
            iso(bx0 + bw, by0 + bd, 0),
            iso(bx0 + bw + 2.2, by0 + bd + 2.2, 0),
            iso(bx0 + 2.2, by0 + bd + 2.2, 0),
          ])}
        />
        {boxes.map(({ f, box }) => {
          const fc = faces(box);
          const top = f.floor === scale.floors;
          return (
            <g key={f.floor} className={cx(styles.floor, styles[`u_${f.use}`])}>
              <polygon className={styles.left} points={poly(fc.left)} />
              <polygon className={styles.right} points={poly(fc.right)} />
              <polygon className={styles.window} points={poly(windowBand(box, 'left', f.use))} />
              <polygon className={styles.window} points={poly(windowBand(box, 'right', f.use))} />
              {top && <polygon className={styles.top} points={poly(fc.top)} />}
            </g>
          );
        })}
        {/* 층수 제한 */}
        {capZ !== null && (
          <g className={styles.cap}>
            <polyline points={poly([iso(bx0, by0, capZ), iso(bx0 + bw, by0, capZ), iso(bx0 + bw, by0 + bd, capZ)])} />
            <text x={labelX} y={iso(bx0 + bw, by0, capZ).y - 6} className={styles.capText}>
              {fmt(t.capLine, { n: scale.floorCap ?? 0 })}
            </text>
          </g>
        )}
        {/* 층 이름표 */}
        {boxes.map(({ f, box }) => {
          const anchor = iso(box.x1, box.y1 - bd / 2, (box.z0 + box.z1) / 2);
          return (
            <g key={`l${f.floor}`} className={styles.labelRow}>
              <line x1={anchor.x + 2} y1={anchor.y} x2={labelX - 4} y2={anchor.y} className={styles.leader} />
              <circle cx={anchor.x + 2} cy={anchor.y} r={1.8} className={cx(styles.dot, styles[`d_${f.use}`])} />
              <text x={labelX} y={anchor.y + 4} className={styles.labelText}>
                <tspan className={styles.labelFloor}>{fmt(t.floorLabel, { floor: f.floor })}</tspan>
                <tspan dx={6}>{t.usesShort[f.use]}</tspan>
                <tspan dx={6} className={styles.labelArea}>
                  {fmt(t.floorArea, { area: formatArea(f.areaM2) })}
                </tspan>
              </text>
            </g>
          );
        })}
        {/* 대지 이름표 (대지면적을 알 때만 — 모르면 판 크기는 건폐율로 어림한 것) */}
        {scale.siteAreaM2 !== null && scale.siteAreaM2 > 0 && (
          <text x={iso(siteW, siteD, 0).x} y={iso(siteW, siteD, -0.6).y + 20} textAnchor="middle" className={styles.siteText}>
            {fmt(t.siteLabel, { area: formatArea(scale.siteAreaM2) })}
          </text>
        )}
      </svg>
    </figure>
  );
}
