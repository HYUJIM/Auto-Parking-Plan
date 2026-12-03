package com.autoparkingplan.server.parcels;

import java.util.ArrayList;
import java.util.List;
import java.util.Optional;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import com.autoparkingplan.common.Json;
import com.autoparkingplan.common.Times;
import com.autoparkingplan.external.BuildingFootprint;
import com.autoparkingplan.external.CadastralParcel;
import com.autoparkingplan.external.UpstreamError;
import com.autoparkingplan.external.VWorldApi;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * 필지 주변의 지적선 ↔ 배경 지도 어긋남 추정 ({@link AlignmentEstimator}) 을 브이월드 자료로 돌리고, 필지 캐시(source_meta)에 저장할
 * 결과를 만든다. 결과는 화면 표시(위성지도 위 경계 위치)와 배치 계산(건물 윤곽선을 지적 좌표로 옮겨 겹쳐 보기)에 같이 쓴다.
 * 법적 면적·검토·CAD 좌표는 지적 좌표 그대로다.
 *
 * <p>source_meta.alignment = {v, status: estimated|insufficient, east_m, north_m, score_ratio, cadastral_count, building_count,
 * estimated_at}. 조회 실패는 저장하지 않는다 (다음 조회가 다시 시도).
 */
public final class CadastralAlignment {
    private static final Logger log = LoggerFactory.getLogger(CadastralAlignment.class);
    /** 추정 방법이 바뀌면 올린다 — 저장된 값의 v 가 다르면 다시 추정한다 */
    public static final int VERSION = 1;
    public static final String META_KEY = "alignment";

    private final VWorldApi vworld;

    public CadastralAlignment(VWorldApi vworld) {
        this.vworld = vworld;
    }

    /** 저장된 결과가 지금 방법으로 만든 것인지. */
    public static boolean isCurrent(JsonNode meta) {
        JsonNode a = meta == null ? null : meta.get(META_KEY);
        return a != null && a.isObject() && a.has("v") && a.get("v").asInt() == VERSION;
    }

    /**
     * 화면·배치에 쓸 이동량 {east_m, north_m}. 추정하지 못했거나 저장된 값이 없으면 null.
     * (source_meta 의 alignment 또는 응답의 display_shift 어느 쪽을 받아도 된다)
     */
    public static ObjectNode displayShift(JsonNode alignment) {
        if (alignment == null || !alignment.isObject()) {
            return null;
        }
        if (alignment.has("status") && !"estimated".equals(alignment.get("status").asString())) {
            return null;
        }
        JsonNode e = alignment.get("east_m");
        JsonNode nn = alignment.get("north_m");
        if (e == null || nn == null || !e.isNumber() || !nn.isNumber()) {
            return null;
        }
        double east = e.asDouble();
        double north = nn.asDouble();
        if (!Double.isFinite(east) || !Double.isFinite(north) || Math.abs(east) > AlignmentEstimator.MAX_SHIFT_M
                || Math.abs(north) > AlignmentEstimator.MAX_SHIFT_M) {
            return null;
        }
        ObjectNode o = Json.object();
        o.put("east_m", east);
        o.put("north_m", north);
        return o;
    }

    /** 경도·위도를 (east, north) m 만큼 옮긴다 (필지 크기 범위의 평면 근사). */
    public static double[] shift(double lng, double lat, double eastM, double northM) {
        double k = AlignmentEstimator.K;
        return new double[] {lng + eastM / (k * Math.cos(Math.toRadians(lat))), lat + northM / k};
    }

    /** 중심 좌표 주변으로 추정. 브이월드 조회가 실패하면 empty. */
    public Optional<ObjectNode> estimate(double lng, double lat) {
        if (vworld == null || !Double.isFinite(lng) || !Double.isFinite(lat)) {
            return Optional.empty();
        }
        double k = AlignmentEstimator.K;
        double cos = Math.cos(Math.toRadians(lat));
        double h = AlignmentEstimator.HALF_M;
        double hb = AlignmentEstimator.HALF_M + AlignmentEstimator.MAX_SHIFT_M;
        List<CadastralParcel> parcels;
        List<BuildingFootprint> buildings;
        try {
            parcels = vworld.getParcelsInBox(lng - h / (k * cos), lat - h / k, lng + h / (k * cos), lat + h / k);
            // 주변 필지가 적으면 어차피 추정하지 않으므로 건물은 부르지 않는다 (할당량 절약)
            buildings = parcels.size() < AlignmentEstimator.MIN_FEATURES ? List.of()
                    : vworld.getBuildingFootprints(lng - hb / (k * cos), lat - hb / k, lng + hb / (k * cos), lat + hb / k);
        } catch (UpstreamError | IllegalArgumentException e) {
            log.warn("지적선 정합 추정용 조회 실패 (보정 없이 표시): {}", e.getMessage());
            return Optional.empty();
        } catch (RuntimeException e) {
            log.warn("지적선 정합 추정용 조회 중 오류 (보정 없이 표시): {}", e.toString());
            return Optional.empty();
        }
        List<JsonNode> cad = new ArrayList<>();
        parcels.forEach(p -> cad.add(p.geometry()));
        List<JsonNode> bld = new ArrayList<>();
        buildings.forEach(b -> bld.add(b.geometry()));
        AlignmentEstimator.Result r = AlignmentEstimator.estimate(lng, lat, cad, bld);
        return Optional.of(toJson(r));
    }

    static ObjectNode toJson(AlignmentEstimator.Result r) {
        ObjectNode o = Json.object();
        o.put("v", VERSION);
        o.put("status", r.status() == AlignmentEstimator.Status.ESTIMATED ? "estimated" : "insufficient");
        o.put("east_m", r.eastM());
        o.put("north_m", r.northM());
        o.put("score_ratio", r.scoreRatio());
        o.put("cadastral_count", r.cadastralCount());
        o.put("building_count", r.buildingCount());
        o.put("estimated_at", Times.isoformat(Times.now()));
        return o;
    }
}
