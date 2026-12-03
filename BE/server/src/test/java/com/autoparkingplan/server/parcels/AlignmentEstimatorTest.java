package com.autoparkingplan.server.parcels;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;

import java.util.ArrayList;
import java.util.List;
import java.util.Random;

import org.junit.jupiter.api.Test;

import com.autoparkingplan.common.Json;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

/** 지적선 ↔ 배경 지도 어긋남 추정: 이동량을 아는 가짜 동네로 되찾는지 본다. */
public class AlignmentEstimatorTest {

    /** 가짜 동네 (평면 m, x=동, y=북): 지적 필지와, 필지 안 건물을 (tx, ty) 만큼 옮긴 것 (= 위성사진 기준 건물). */
    public record Town(List<double[][]> lots, List<double[][]> buildings) {
    }

    public static double[][] rect(double x0, double y0, double x1, double y1) {
        return new double[][] {{x0, y0}, {x1, y0}, {x1, y1}, {x0, y1}, {x0, y0}};
    }

    /**
     * 동서로 긴 가구(블록) 가 도로를 사이에 두고 줄지어 있고, 가구마다 필지 너비가 제각각이다.
     * 건물은 필지 안에서 사방 0.3~2.5 m 물러나 있고, 다섯 필지 중 하나는 빈 땅이다.
     */
    public static Town town(long seed, double tx, double ty) {
        Random r = new Random(seed);
        List<double[][]> lots = new ArrayList<>();
        List<double[][]> blds = new ArrayList<>();
        double y = -160;
        while (y < 160) {
            double depth = 15 + r.nextDouble() * 10;
            for (int row = 0; row < 2; row++) { // 가구 = 앞뒤 두 줄
                double x = -160 + r.nextDouble() * 10;
                while (x < 160) {
                    double w = 10 + r.nextDouble() * 12;
                    double y0 = y + row * depth;
                    lots.add(rect(x, y0, x + w, y0 + depth));
                    if (r.nextInt(5) != 0) {
                        double a = 0.3 + r.nextDouble() * 2.2;
                        double b = 0.3 + r.nextDouble() * 2.2;
                        double c = 0.3 + r.nextDouble() * 2.2;
                        double d = 0.3 + r.nextDouble() * 2.2;
                        blds.add(rect(x + a + tx, y0 + b + ty, x + w - c + tx, y0 + depth - d + ty));
                    }
                    x += w;
                }
            }
            y += 2 * depth + 6 + r.nextDouble() * 6; // 도로
        }
        return new Town(lots, blds);
    }

    static AlignmentEstimator.Result run(Town t) {
        return AlignmentEstimator.estimateLocal(t.lots(), t.buildings(), t.lots().size(), t.buildings().size());
    }

    @Test
    void recoversKnownShifts() {
        double[][] shifts = {{5.0, -19.0}, {-2.25, -7.25}, {-13.0, -14.0}, {7.3, 11.6}, {1.8, -2.6}};
        long seed = 1;
        for (double[] s : shifts) {
            AlignmentEstimator.Result r = run(town(seed++, s[0], s[1]));
            assertThat(r.status()).as("shift %s,%s", s[0], s[1]).isEqualTo(AlignmentEstimator.Status.ESTIMATED);
            assertThat(r.eastM()).as("east for %s,%s", s[0], s[1]).isCloseTo(s[0], within(0.5));
            assertThat(r.northM()).as("north for %s,%s", s[0], s[1]).isCloseTo(s[1], within(0.5));
            assertThat(r.scoreRatio()).isLessThanOrEqualTo(AlignmentEstimator.MAX_SCORE_RATIO);
        }
    }

    @Test
    void alreadyAlignedNeedsNoShift() {
        AlignmentEstimator.Result r = run(town(9, 0, 0));
        // 지적선이 건물을 하나도 가로지르지 않으면 옮길 근거가 없으므로 그대로 둔다
        assertThat(r.eastM()).isZero();
        assertThat(r.northM()).isZero();
        // 1 m 안팎의 어긋남은 건물 가장자리 오차(EDGE_M)에 묻혀 구별되지 않는다 — 옮기지 않아도 화면에서 거의 맞는다
        AlignmentEstimator.Result small = run(town(10, 0.6, -0.4));
        assertThat(Math.hypot(small.eastM() - 0.6, small.northM() + 0.4)).isLessThan(1.0);
    }

    @Test
    void tooFewFeaturesIsInsufficient() {
        Town t = town(3, 4, 4);
        List<double[][]> fewLots = t.lots().subList(0, AlignmentEstimator.MIN_FEATURES - 1);
        AlignmentEstimator.Result r = AlignmentEstimator.estimateLocal(fewLots, t.buildings(), fewLots.size(), t.buildings().size());
        assertThat(r.status()).isEqualTo(AlignmentEstimator.Status.INSUFFICIENT);
        assertThat(r.eastM()).isZero();
        assertThat(r.northM()).isZero();

        List<double[][]> fewBld = t.buildings().subList(0, AlignmentEstimator.MIN_FEATURES - 1);
        assertThat(AlignmentEstimator.estimateLocal(t.lots(), fewBld, t.lots().size(), fewBld.size()).status())
                .isEqualTo(AlignmentEstimator.Status.INSUFFICIENT);
    }

    @Test
    void buildingsUnrelatedToLotsAreNotTrusted() {
        // 필지와 상관없이 흩어진 큰 건물: 어디로 옮겨도 지적선이 건물을 가로지른다 → 믿을 만한 이동량이 없다
        Town t = town(5, 0, 0);
        Random r = new Random(7);
        List<double[][]> blds = new ArrayList<>();
        for (int i = 0; i < 400; i++) {
            double x = -150 + r.nextDouble() * 300;
            double y = -150 + r.nextDouble() * 300;
            blds.add(rect(x, y, x + 25 + r.nextDouble() * 30, y + 25 + r.nextDouble() * 30));
        }
        AlignmentEstimator.Result res = AlignmentEstimator.estimateLocal(t.lots(), blds, t.lots().size(), blds.size());
        assertThat(res.status()).isEqualTo(AlignmentEstimator.Status.INSUFFICIENT);
        assertThat(res.eastM()).isZero();
        assertThat(res.northM()).isZero();
    }

    @Test
    void geoJsonInputGivesTheSameShift() {
        double lng0 = 128.63;
        double lat0 = 35.85;
        double cos = Math.cos(Math.toRadians(lat0));
        Town t = town(11, -6.5, 9.0);
        List<JsonNode> cad = new ArrayList<>();
        for (double[][] ring : t.lots()) {
            cad.add(multiPolygon(ring, lng0, lat0, cos));
        }
        List<JsonNode> bld = new ArrayList<>();
        for (double[][] ring : t.buildings()) {
            bld.add(polygon(ring, lng0, lat0, cos));
        }
        bld.add(Json.object()); // 형식이 맞지 않는 도형은 건너뛴다
        AlignmentEstimator.Result r = AlignmentEstimator.estimate(lng0, lat0, cad, bld);
        assertThat(r.status()).isEqualTo(AlignmentEstimator.Status.ESTIMATED);
        assertThat(r.eastM()).isCloseTo(-6.5, within(0.5));
        assertThat(r.northM()).isCloseTo(9.0, within(0.5));
    }

    static ArrayNode ringJson(double[][] ring, double lng0, double lat0, double cos) {
        ArrayNode a = Json.array();
        for (double[] p : ring) {
            a.addArray().add(lng0 + p[0] / (AlignmentEstimator.K * cos)).add(lat0 + p[1] / AlignmentEstimator.K);
        }
        return a;
    }

    static ObjectNode polygon(double[][] ring, double lng0, double lat0, double cos) {
        ObjectNode g = Json.object();
        g.put("type", "Polygon");
        g.putArray("coordinates").add(ringJson(ring, lng0, lat0, cos));
        return g;
    }

    static ObjectNode multiPolygon(double[][] ring, double lng0, double lat0, double cos) {
        ObjectNode g = Json.object();
        g.put("type", "MultiPolygon");
        g.putArray("coordinates").addArray().add(ringJson(ring, lng0, lat0, cos));
        return g;
    }

    // ── CadastralAlignment 의 저장·응답 모양 ──

    @Test
    void displayShiftOnlyForTrustedEstimates() {
        ObjectNode ok = CadastralAlignment.toJson(new AlignmentEstimator.Result(AlignmentEstimator.Status.ESTIMATED, 5.0, -19.0, 0.2, 80, 60));
        assertThat(ok.get("v").intValue()).isEqualTo(CadastralAlignment.VERSION);
        assertThat(ok.get("status").stringValue()).isEqualTo("estimated");
        ObjectNode shift = CadastralAlignment.displayShift(ok);
        assertThat(shift.get("east_m").doubleValue()).isEqualTo(5.0);
        assertThat(shift.get("north_m").doubleValue()).isEqualTo(-19.0);
        assertThat(shift.size()).isEqualTo(2);
        // 응답의 display_shift (status 없음) 를 다시 넣어도 같은 값
        assertThat(CadastralAlignment.displayShift(shift)).isEqualTo(shift);

        ObjectNode low = CadastralAlignment.toJson(AlignmentEstimator.Result.insufficient(0.9, 30, 5));
        assertThat(low.get("status").stringValue()).isEqualTo("insufficient");
        assertThat(CadastralAlignment.displayShift(low)).isNull();

        ObjectNode far = Json.object();
        far.put("east_m", 30.0);
        far.put("north_m", 0.0);
        assertThat(CadastralAlignment.displayShift(far)).isNull();
        ObjectNode text = Json.object();
        text.put("east_m", "5");
        text.put("north_m", 0.0);
        assertThat(CadastralAlignment.displayShift(text)).isNull();
        assertThat(CadastralAlignment.displayShift(null)).isNull();
        assertThat(CadastralAlignment.displayShift(tools.jackson.databind.node.NullNode.getInstance())).isNull();
    }

    @Test
    void currentVersionIsKept() {
        ObjectNode meta = Json.object();
        assertThat(CadastralAlignment.isCurrent(meta)).isFalse();
        meta.set(CadastralAlignment.META_KEY, CadastralAlignment.toJson(AlignmentEstimator.Result.insufficient(1.0, 0, 0)));
        assertThat(CadastralAlignment.isCurrent(meta)).isTrue();
        ((ObjectNode) meta.get(CadastralAlignment.META_KEY)).put("v", CadastralAlignment.VERSION - 1);
        assertThat(CadastralAlignment.isCurrent(meta)).isFalse();
    }

    @Test
    void shiftMovesByMetres() {
        double[] p = CadastralAlignment.shift(128.63, 35.85, 10.0, -5.0);
        double cos = Math.cos(Math.toRadians(35.85));
        assertThat((p[0] - 128.63) * AlignmentEstimator.K * cos).isCloseTo(10.0, within(1e-6));
        assertThat((p[1] - 35.85) * AlignmentEstimator.K).isCloseTo(-5.0, within(1e-6));
    }
}
