import { useCallback, useState } from 'react';
import type { ExistingBuildingsMode, LayoutAlternative } from '@/lib/api/types';
import { isParkingNotPermitted, simulationFor } from '@/lib/api/review';
import { useAsync } from '@/lib/useAsync';
import {
  canChooseBuildings,
  defaultBuildingMode,
  pickAlternative,
  shownBuildingsMode,
  simulationForMode,
  type AlternativePick,
} from './existingBuildings';

/**
 * 주차장 배치 시뮬레이션 상태(기본 계산 → 미확인 시 참고 배치 자동 계산 → 건물로 인해 배치안 0개면 철거 가정 자동 전환).
 * 이용화면(/site 지도 미리보기)과 결과 리포트(/report 비교 카드)가 같은 훅과 같은 캐시(simulationFor)를 써서
 * 이용화면에서 계산한 배치를 결과 리포트가 다시 요청하지 않고 바로 이어받습니다.
 */
export function useParkingSimulation(reviewId: string, enabled: boolean) {
  const active = enabled && Boolean(reviewId);
  const simState = useAsync((signal) => simulationFor(reviewId, { signal }), [reviewId], active);
  const sim = simState.status === 'success' ? simState.data : null;

  // 주차장 설치 가능 여부가 '별도 확인'(PARKING_USE_NOT_CONFIRMED)이면 참고 배치를 자동으로 계산해 지도에 바로 표시합니다.
  // 건설 불가(NOT_PERMITTED)는 referenceAllowed=false 이므로 계산하지 않습니다.
  const referenceAllowed = Boolean(
    sim && !sim.simulated && !isParkingNotPermitted(sim) && sim.constraintReasons.includes('PARKING_USE_NOT_CONFIRMED'),
  );
  const refState = useAsync(
    (signal) => simulationFor(reviewId, { includeUnverified: true, signal }),
    [reviewId],
    active && referenceAllowed,
  );
  const refData = refState.status === 'success' ? refState.data : null;
  const refSim = refData?.simulated ? refData : null;

  // 기존 건물: 유지(기본) 계산이 기존 건물 때문에 배치안을 하나도 못 찾았으면 철거 가정(ignore)으로 자동 전환합니다.
  // 사용자가 직접 '기존 건물 유지' 또는 '철거 가정'을 고르면 그 선택을 따릅니다.
  const base = refSim ?? sim;
  const resultKey = `${reviewId}:${refSim ? 'reference' : 'verified'}`;
  const buildingChoice = canChooseBuildings(base);
  const autoIgnore = defaultBuildingMode(base) === 'ignore';
  const [buildingPick, setBuildingPick] = useState<{ key: string; mode: ExistingBuildingsMode } | null>(null);
  const userPickedBuilding = buildingPick?.key === resultKey;
  const buildingMode: ExistingBuildingsMode = buildingChoice
    ? userPickedBuilding
      ? buildingPick.mode
      : autoIgnore
        ? 'ignore'
        : 'keep'
    : 'keep';
  const withReference = refSim !== null;
  const ignoreState = useAsync(
    (signal) => simulationFor(reviewId, { includeUnverified: withReference, existingBuildings: 'ignore', signal }),
    [reviewId, withReference],
    active && buildingMode === 'ignore',
  );
  const onBuildingMode = useCallback((mode: ExistingBuildingsMode) => setBuildingPick({ key: resultKey, mode }), [resultKey]);

  const shown = simulationForMode(base, ignoreState.data, buildingMode);
  const alternatives = shown?.simulated ? (shown.result?.alternatives ?? []) : [];
  const [pick, setPick] = useState<({ key: string } & AlternativePick) | null>(null);
  const selected = pickAlternative(alternatives, pick?.key === resultKey ? pick : null, shown?.result?.recommendedCode);
  const onSelect = useCallback((a: LayoutAlternative) => setPick({ key: resultKey, code: a.code, angle: a.angle }), [resultKey]);

  const autoLoading =
    (referenceAllowed && refState.status === 'loading') || (autoIgnore && !userPickedBuilding && ignoreState.status === 'loading');
  const autoFallback = Boolean(autoIgnore && !userPickedBuilding && shownBuildingsMode(shown) === 'ignore');

  return {
    simState,
    sim,
    referenceAllowed,
    refState,
    refSim,
    buildingChoice,
    buildingMode,
    ignoreState,
    onBuildingMode,
    shown,
    alternatives,
    selected,
    onSelect,
    autoLoading,
    autoFallback,
  };
}
