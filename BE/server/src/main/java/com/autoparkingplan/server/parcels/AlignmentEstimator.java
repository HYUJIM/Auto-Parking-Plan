package com.autoparkingplan.server.parcels;

import java.util.ArrayList;
import java.util.List;

import tools.jackson.databind.JsonNode;

/**
 * 연속지적도 경계선과 배경 지도(위성사진·건물 윤곽선)의 국소 어긋남을 추정한다.
 *
 * <p>연속지적도는 종이 지적도를 옮겨 만든 것이라 동네마다 위성사진보다 수 m~20 m 밀려 있다 (수성구에서 7~19 m 측정).
 * 건물 윤곽선('도로명주소 건물')은 위성사진과 맞는다. 건물은 보통 자기 필지 안에 있으므로, 지적선을 t 만큼 옮겼을 때
 * <b>지적선이 건물 안쪽을 가로지르는 양</b>이 가장 작아지는 t 를 찾으면 그것이 '지적 좌표 + t = 배경 지도 좌표' 인 이동량이다.
 *
 * <p>방법: 중심 주변 {@link #HALF_M} m 사각형을 격자로 그린다. 건물은 안쪽(가장자리 {@link #EDGE_M} m 를 깎아 처마·지붕 기울기 오차를
 * 뺀 부분)을 칠하고, 지적선은 선 위의 점(격자 칸)으로 둔다. 1 m 격자로 ±{@link #MAX_SHIFT_M} m 를 모두 본 뒤, 가장 좋은 곳 주변을
 * 0.25 m 격자로 다시 본다. 점수 = 옮긴 지적선 칸 중 건물 안쪽에 떨어지는 칸 수.
 *
 * <p>믿을 만할 때만 결과를 쓴다: 지적·건물이 각각 {@link #MIN_FEATURES}개 이상, 옮겼을 때 점수가 안 옮긴 점수의
 * {@link #MAX_SCORE_RATIO} 이하, 찾은 이동량이 탐색 범위 끝이 아님. 아니면 {@link Status#INSUFFICIENT} (이동 없음).
 */
public final class AlignmentEstimator {
    /** 추정에 쓰는 지적선 범위 (중심에서 ±m) */
    public static final double HALF_M = 120.0;
    /** 찾는 이동량 범위 (±m) */
    public static final double MAX_SHIFT_M = 25.0;
    /** 건물 가장자리에서 빼는 폭 (m) */
    static final double EDGE_M = 1.0;
    public static final int MIN_FEATURES = 12;
    static final double MAX_SCORE_RATIO = 0.6;
    /** 지구 반지름 (웹 메르카토르와 같은 값) */
    static final double R = 6378137.0;
    static final double K = Math.PI / 180 * R;

    public enum Status { ESTIMATED, INSUFFICIENT }

    /**
     * @param eastM      지적 좌표에 더할 동쪽 이동 (m)
     * @param northM     지적 좌표에 더할 북쪽 이동 (m)
     * @param scoreRatio 옮긴 뒤 점수 / 옮기기 전 점수 (작을수록 확실). 옮기기 전 점수가 0 이면 1
     */
    public record Result(Status status, double eastM, double northM, double scoreRatio, int cadastralCount, int buildingCount) {
        static Result insufficient(double ratio, int cad, int bld) {
            return new Result(Status.INSUFFICIENT, 0.0, 0.0, ratio, cad, bld);
        }
    }

    private AlignmentEstimator() {
    }

    /** 지적·건물 도형 (GeoJSON Polygon/MultiPolygon, [경도, 위도]) 목록으로 추정. */
    public static Result estimate(double lng0, double lat0, List<JsonNode> cadastral, List<JsonNode> buildings) {
        double cos = Math.cos(Math.toRadians(lat0));
        List<double[][]> cad = new ArrayList<>();
        for (JsonNode g : cadastral) {
            cad.addAll(rings(g, lng0, lat0, cos));
        }
        List<double[][]> bld = new ArrayList<>();
        for (JsonNode g : buildings) {
            bld.addAll(rings(g, lng0, lat0, cos));
        }
        return estimateLocal(cad, bld, cadastral.size(), buildings.size());
    }

    /** 평면 좌표(중심 기준 m, x=동, y=북) 고리로 추정. 시험용으로도 쓴다. */
    static Result estimateLocal(List<double[][]> cad, List<double[][]> bld, int cadCount, int bldCount) {
        if (cadCount < MIN_FEATURES || bldCount < MIN_FEATURES) {
            return Result.insufficient(1.0, cadCount, bldCount);
        }
        // 1단계: 1 m 격자, ±MAX_SHIFT_M
        Grid coarse = new Grid(1.0, cad, bld);
        int m = (int) Math.round(MAX_SHIFT_M / coarse.res);
        long base = coarse.score(0, 0);
        int[] best = coarse.search(-m, m, -m, m, 0, 0);
        if (base <= 0) {
            return Result.insufficient(1.0, cadCount, bldCount);
        }
        if (Math.abs(best[0]) >= m || Math.abs(best[1]) >= m) {
            return Result.insufficient((double) best[2] / base, cadCount, bldCount);
        }
        // 같은 점수가 넓게 이어지면(건물이 경계에서 떨어져 있어 몇 m 를 옮겨도 똑같이 맞는 경우) 그 가운데를 쓴다
        int[] mid = coarse.plateauCentre(best, (int) Math.round(3.0 / coarse.res));
        // 2단계: 0.25 m 격자, 1단계 결과 ±1.5 m
        Grid fine = new Grid(0.25, cad, bld);
        int c0x = (int) Math.round(mid[0] * coarse.res / fine.res);
        int c0y = (int) Math.round(mid[1] * coarse.res / fine.res);
        int w = (int) Math.round(1.5 / fine.res);
        long fineBase = fine.score(0, 0);
        int[] fb = fine.search(c0x - w, c0x + w, c0y - w, c0y + w, c0x, c0y);
        fb = fine.plateauCentre(fb, w);
        double ratio = fineBase <= 0 ? 1.0 : (double) fb[2] / fineBase;
        if (ratio > MAX_SCORE_RATIO) {
            return Result.insufficient(ratio, cadCount, bldCount);
        }
        return new Result(Status.ESTIMATED, fb[0] * fine.res, fb[1] * fine.res, Math.round(ratio * 1000) / 1000.0, cadCount, bldCount);
    }

    /** GeoJSON → 각 다각형의 바깥 고리 (평면 m). 형식이 맞지 않는 것은 건너뛴다. */
    static List<double[][]> rings(JsonNode g, double lng0, double lat0, double cos) {
        List<double[][]> out = new ArrayList<>();
        if (g == null || !g.isObject() || g.get("coordinates") == null) {
            return out;
        }
        String type = g.get("type") == null ? "" : g.get("type").asString();
        JsonNode coords = g.get("coordinates");
        List<JsonNode> polys = new ArrayList<>();
        if ("Polygon".equals(type)) {
            polys.add(coords);
        } else if ("MultiPolygon".equals(type)) {
            coords.forEach(polys::add);
        }
        for (JsonNode poly : polys) {
            JsonNode ring = poly.isArray() && !poly.isEmpty() ? poly.get(0) : null;
            if (ring == null || !ring.isArray() || ring.size() < 3) {
                continue;
            }
            double[][] pts = new double[ring.size()][];
            int n = 0;
            for (JsonNode p : ring) {
                if (p.isArray() && p.size() >= 2 && p.get(0).isNumber() && p.get(1).isNumber()) {
                    pts[n++] = new double[] {(p.get(0).asDouble() - lng0) * K * cos, (p.get(1).asDouble() - lat0) * K};
                }
            }
            if (n >= 3) {
                out.add(java.util.Arrays.copyOf(pts, n));
            }
        }
        return out;
    }

    /**
     * 한 해상도의 격자: 건물 안쪽 칸(mask)과 지적선 칸 목록(lineX, lineY).
     * 칸 (i, j) 는 x = (i - off) * res, y = (j - off) * res. 지적선은 ±HALF_M 안쪽만, 건물은 이동 범위까지 넓게 그린다.
     */
    static final class Grid {
        final double res;
        final int n;
        final int off;
        final boolean[] mask;
        final int[] lineX;
        final int[] lineY;

        Grid(double res, List<double[][]> cad, List<double[][]> bld) {
            this.res = res;
            double extent = HALF_M + MAX_SHIFT_M + 2;
            this.off = (int) Math.ceil(extent / res);
            this.n = 2 * off + 1;
            this.mask = erode(fill(bld), (int) Math.round(EDGE_M / res));
            boolean[] seen = new boolean[n * n];
            List<int[]> pts = new ArrayList<>();
            double step = res / 2;
            for (double[][] ring : cad) {
                for (int k = 0; k < ring.length; k++) {
                    double[] a = ring[k];
                    double[] b = ring[(k + 1) % ring.length];
                    double len = Math.hypot(b[0] - a[0], b[1] - a[1]);
                    int steps = Math.max(1, (int) Math.ceil(len / step));
                    for (int s = 0; s <= steps; s++) {
                        double x = a[0] + (b[0] - a[0]) * s / steps;
                        double y = a[1] + (b[1] - a[1]) * s / steps;
                        if (Math.abs(x) > HALF_M || Math.abs(y) > HALF_M) {
                            continue;
                        }
                        int i = (int) Math.floor(x / res) + off;
                        int j = (int) Math.floor(y / res) + off;
                        if (i < 0 || j < 0 || i >= n || j >= n || seen[j * n + i]) {
                            continue;
                        }
                        seen[j * n + i] = true;
                        pts.add(new int[] {i, j});
                    }
                }
            }
            lineX = new int[pts.size()];
            lineY = new int[pts.size()];
            for (int k = 0; k < pts.size(); k++) {
                lineX[k] = pts.get(k)[0];
                lineY[k] = pts.get(k)[1];
            }
        }

        /** 지적선을 (dx, dy) 칸 옮겼을 때 건물 안쪽에 떨어지는 칸 수. */
        long score(int dx, int dy) {
            long s = 0;
            for (int k = 0; k < lineX.length; k++) {
                int i = lineX[k] + dx;
                int j = lineY[k] + dy;
                if (i >= 0 && j >= 0 && i < n && j < n && mask[j * n + i]) {
                    s++;
                }
            }
            return s;
        }

        /** 범위 안 최소 점수 {dx, dy, score}. 같은 점수면 (cx, cy) 에 가까운 쪽. */
        int[] search(int x0, int x1, int y0, int y1, int cx, int cy) {
            long best = Long.MAX_VALUE;
            int bx = cx;
            int by = cy;
            for (int dy = y0; dy <= y1; dy++) {
                for (int dx = x0; dx <= x1; dx++) {
                    long s = score(dx, dy);
                    if (s < best || (s == best && dist2(dx - cx, dy - cy) < dist2(bx - cx, by - cy))) {
                        best = s;
                        bx = dx;
                        by = dy;
                    }
                }
            }
            return new int[] {bx, by, (int) Math.min(best, Integer.MAX_VALUE)};
        }

        /**
         * best = {dx, dy, score} 둘레 r 칸 안에서 점수가 best 와 같은 칸들의 가운데 {dx, dy, score}.
         * 가운데 칸의 점수가 더 나쁘면(같은 점수 칸이 둘로 갈라진 경우) best 를 그대로 돌려준다.
         */
        int[] plateauCentre(int[] best, int r) {
            long sx = 0;
            long sy = 0;
            long c = 0;
            for (int dy = best[1] - r; dy <= best[1] + r; dy++) {
                for (int dx = best[0] - r; dx <= best[0] + r; dx++) {
                    if (score(dx, dy) == best[2]) {
                        sx += dx;
                        sy += dy;
                        c++;
                    }
                }
            }
            if (c <= 1) {
                return best;
            }
            int mx = (int) Math.round((double) sx / c);
            int my = (int) Math.round((double) sy / c);
            return score(mx, my) == best[2] ? new int[] {mx, my, best[2]} : best;
        }

        private static long dist2(int a, int b) {
            return (long) a * a + (long) b * b;
        }

        /** 다각형 안쪽 칸 (짝홀 규칙, 칸 중심 기준). */
        private boolean[] fill(List<double[][]> polys) {
            boolean[] g = new boolean[n * n];
            double[] xs = new double[64];
            for (double[][] ring : polys) {
                double minY = Double.MAX_VALUE;
                double maxY = -Double.MAX_VALUE;
                for (double[] p : ring) {
                    minY = Math.min(minY, p[1]);
                    maxY = Math.max(maxY, p[1]);
                }
                int j0 = Math.max(0, (int) Math.floor(minY / res) + off);
                int j1 = Math.min(n - 1, (int) Math.floor(maxY / res) + off);
                for (int j = j0; j <= j1; j++) {
                    double y = (j - off + 0.5) * res;
                    int c = 0;
                    for (int k = 0; k < ring.length; k++) {
                        double[] a = ring[k];
                        double[] b = ring[(k + 1) % ring.length];
                        if ((a[1] <= y) != (b[1] <= y)) {
                            if (c == xs.length) {
                                xs = java.util.Arrays.copyOf(xs, c * 2);
                            }
                            xs[c++] = a[0] + (y - a[1]) * (b[0] - a[0]) / (b[1] - a[1]);
                        }
                    }
                    java.util.Arrays.sort(xs, 0, c);
                    for (int k = 0; k + 1 < c; k += 2) {
                        int i0 = Math.max(0, (int) Math.ceil(xs[k] / res - 0.5) + off);
                        int i1 = Math.min(n - 1, (int) Math.floor(xs[k + 1] / res - 0.5) + off);
                        for (int i = i0; i <= i1; i++) {
                            g[j * n + i] = true;
                        }
                    }
                }
            }
            return g;
        }

        /** r 칸 정사각형 침식 (가로·세로 분리). */
        private boolean[] erode(boolean[] g, int r) {
            if (r <= 0) {
                return g;
            }
            boolean[] h = new boolean[n * n];
            for (int j = 0; j < n; j++) {
                int run = 0;
                for (int i = 0; i < n; i++) {
                    run = g[j * n + i] ? run + 1 : 0;
                    if (run >= 2 * r + 1) {
                        h[j * n + i - r] = true;
                    }
                }
            }
            boolean[] v = new boolean[n * n];
            for (int i = 0; i < n; i++) {
                int run = 0;
                for (int j = 0; j < n; j++) {
                    run = h[j * n + i] ? run + 1 : 0;
                    if (run >= 2 * r + 1) {
                        v[(j - r) * n + i] = true;
                    }
                }
            }
            return v;
        }
    }
}
