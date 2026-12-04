/**
 * 水文测验核心计算引擎（纯函数，无平台依赖，可在 Node/网页/手机上直接跑）。
 *
 * 术语：
 *  - 起点距：垂线上某点到断面起点（左岸桩）的水平距离，m
 *  - 相对水深：测点距水面的深度 / 垂线水深，0=水面，1=河底
 *  - 部分面积法：相邻两条测速垂线间的水域为一个"部分"，
 *    部分面积 × 部分平均流速 = 部分流量，各部分流量之和为断面流量。
 */
import type { AppSettings, PointMethod, RatingPoint } from './types';
import { FIVE_POINT_WEIGHTS, POINT_LAYOUT } from './settings';

export const round2 = (x: number): number => Math.round((x + Number.EPSILON) * 100) / 100;
export const round3 = (x: number): number => Math.round((x + Number.EPSILON) * 1000) / 1000;

/** 数值显示：保留 n 位小数，去掉 -0 */
export function fmt(x: number | null | undefined, digits = 2): string {
  if (x === null || x === undefined || Number.isNaN(x)) return '—';
  const v = Object.is(x, -0) ? 0 : x;
  return v.toFixed(digits);
}

// ---------------------------------------------------------------- 测法分档

/**
 * 按水深选择测法：
 *   h < depthThresholdOne   → 一点法
 *   h < depthThresholdTwo   → 二点法
 *   h < depthThresholdThree → 三点法
 *   更深                    → deepMethod（三点法或五点法）
 */
export function pickMethod(depth: number, settings: AppSettings): PointMethod {
  if (depth < settings.depthThresholdOne) return 'one';
  if (depth < settings.depthThresholdTwo) return 'two';
  if (depth < settings.depthThresholdThree) return 'three';
  return settings.deepMethod;
}

/** 某测法的测点相对水深（已按 sortOrder 排序） */
export function relativeDepthsFor(method: PointMethod): number[] {
  return [...POINT_LAYOUT[method]];
}

export interface PlannedPoint {
  relativeDepth: number;
  /** 仪器下放绝对深度 m（相对水深 × 垂线水深） */
  absoluteDepth: number;
}

/** 给定水深和测法，生成测点布置（含每个测点的下放深度） */
export function planPoints(depth: number, method: PointMethod): PlannedPoint[] {
  return relativeDepthsFor(method).map((rel) => ({
    relativeDepth: rel,
    absoluteDepth: round2(rel * depth),
  }));
}

// ---------------------------------------------------------------- 流速仪公式

/**
 * 流速仪检定公式：v = K · n + c，其中 n = N / T（转/秒）。
 * N=转数，T=历时(s)，K=桨叶螺距系数，c=摩阻修正。
 */
export function meterVelocity(
  revolutions: number,
  durationSec: number,
  K: number,
  C: number,
): number {
  if (durationSec <= 0) return Number.NaN;
  return K * (revolutions / durationSec) + C;
}

/** 转率是否在检定范围内（范围为 null 表示不限） */
export function rpsInRange(
  revolutions: number,
  durationSec: number,
  minRps: number | null,
  maxRps: number | null,
): boolean {
  if (durationSec <= 0) return false;
  const rps = revolutions / durationSec;
  if (minRps !== null && rps < minRps) return false;
  if (maxRps !== null && rps > maxRps) return false;
  return true;
}

/** 测点历时校验：不得少于规定秒数 */
export function durationOk(durationSec: number | null, settings: AppSettings): boolean {
  return durationSec !== null && durationSec >= settings.minDurationSec;
}

// ---------------------------------------------------------------- 垂线平均流速

/**
 * 垂线平均流速：
 *  一点法 vm = v0.6
 *  二点法 vm = (v0.2 + v0.8) / 2
 *  三点法 vm = (v0.2 + v0.6 + v0.8) / 3
 *  五点法 vm = 0.1v0.0 + 0.3v0.2 + 0.3v0.6 + 0.2v0.8 + 0.1v1.0
 *
 * @param velocities 与 relativeDepthsFor(method) 同序的测点流速，缺测点给 null
 * @returns 平均流速；测点不全时返回 null
 */
export function verticalMeanVelocity(
  method: PointMethod,
  velocities: (number | null)[],
): number | null {
  const rels = relativeDepthsFor(method);
  if (velocities.length !== rels.length) return null;
  if (velocities.some((v) => v === null || Number.isNaN(v))) return null;
  const v = velocities as number[];

  switch (method) {
    case 'one':
      return v[0]!;
    case 'two':
      return (v[0]! + v[1]!) / 2;
    case 'three':
      return (v[0]! + v[1]! + v[2]!) / 3;
    case 'five': {
      const w = FIVE_POINT_WEIGHTS;
      return (
        w[0]! * v[0]! +
        w[1]! * v[1]! +
        w[2]! * v[2]! +
        w[3]! * v[3]! +
        w[4]! * v[4]!
      );
    }
  }
}

// ---------------------------------------------------------------- 部分面积法

export interface InputPoint {
  /** 起点距 m */
  distance: number;
  /** 水深 m */
  depth: number;
  /** 垂线平均流速 m/s，null 表示该垂线未测完（不计入） */
  meanVelocity: number | null;
}

export interface PartialSegment {
  /** 部分编号，从左到右 0..n-1 */
  index: number;
  leftDistance: number;
  rightDistance: number;
  /** 部分宽 m */
  width: number;
  /** 部分面积 m² */
  area: number;
  /** 部分平均流速 m/s */
  velocity: number;
  /** 部分流量 m³/s */
  discharge: number;
  /** 是否岸边部分（两端为水边，不是测速垂线） */
  isBank: boolean;
  /** 岸边部分时的岸边系数 */
  bankCoeff: number | null;
}

export interface DischargeResult {
  /** 总流量 m³/s */
  Q: number;
  /** 过水断面面积 m² */
  area: number;
  /** 水面宽 m */
  width: number;
  /** 断面平均流速 m/s = Q / A */
  avgVelocity: number;
  /** 各部分明细 */
  segments: PartialSegment[];
  /** 最大部分流量占比（%） */
  maxPartialRatioPct: number;
  /** 占比最大的部分编号 */
  maxPartialIndex: number;
}

/**
 * 部分面积法计算断面流量。
 *
 * 垂线按起点距升序排列；左右水边之间为水面宽。
 * - 岸边部分（水边到第一条/最后一条测速垂线）：
 *     A = α · (b/2) · h，q = A · vm，α=岸边系数
 * - 中间部分（两条测速垂线之间）：
 *     A = (h_i + h_{i+1}) / 2 · b，q = A · (vm_i + vm_{i+1}) / 2
 *
 * 未测完（meanVelocity 为 null）的垂线会被跳过，并在 skipped 中报告。
 */
export function computeDischarge(
  points: InputPoint[],
  leftEdge: number,
  rightEdge: number,
  leftBankCoeff: number,
  rightBankCoeff: number,
): DischargeResult {
  const pts = [...points].sort((a, b) => a.distance - b.distance);
  const segments: PartialSegment[] = [];
  let area = 0;
  let Q = 0;

  const valid = pts.filter((p) => p.meanVelocity !== null);
  if (valid.length === 0) {
    return {
      Q: 0,
      area: 0,
      width: Math.max(0, rightEdge - leftEdge),
      avgVelocity: 0,
      segments: [],
      maxPartialRatioPct: 0,
      maxPartialIndex: -1,
    };
  }

  // 左岸水边 → 第一条测速垂线
  const first = valid[0]!;
  if (first.distance > leftEdge) {
    const b = first.distance - leftEdge;
    const a = leftBankCoeff * (b / 2) * first.depth;
    const q = a * first.meanVelocity!;
    segments.push({
      index: 0,
      leftDistance: leftEdge,
      rightDistance: first.distance,
      width: b,
      area: a,
      velocity: first.meanVelocity!,
      discharge: q,
      isBank: true,
      bankCoeff: leftBankCoeff,
    });
    area += a;
    Q += q;
  }

  // 测速垂线之间
  for (let i = 0; i < valid.length - 1; i++) {
    const p1 = valid[i]!;
    const p2 = valid[i + 1]!;
    const b = p2.distance - p1.distance;
    if (b <= 0) continue;
    const a = ((p1.depth + p2.depth) / 2) * b;
    const v = (p1.meanVelocity! + p2.meanVelocity!) / 2;
    const q = a * v;
    segments.push({
      index: segments.length,
      leftDistance: p1.distance,
      rightDistance: p2.distance,
      width: b,
      area: a,
      velocity: v,
      discharge: q,
      isBank: false,
      bankCoeff: null,
    });
    area += a;
    Q += q;
  }

  // 最后一条测速垂线 → 右岸水边
  const last = valid[valid.length - 1]!;
  if (rightEdge > last.distance) {
    const b = rightEdge - last.distance;
    const a = rightBankCoeff * (b / 2) * last.depth;
    const q = a * last.meanVelocity!;
    segments.push({
      index: segments.length,
      leftDistance: last.distance,
      rightDistance: rightEdge,
      width: b,
      area: a,
      velocity: last.meanVelocity!,
      discharge: q,
      isBank: true,
      bankCoeff: rightBankCoeff,
    });
    area += a;
    Q += q;
  }

  let maxPartialRatioPct = 0;
  let maxPartialIndex = -1;
  for (const s of segments) {
    const ratio = Q > 0 ? (s.discharge / Q) * 100 : 0;
    if (ratio > maxPartialRatioPct) {
      maxPartialRatioPct = ratio;
      maxPartialIndex = s.index;
    }
  }

  return {
    Q,
    area,
    width: rightEdge - leftEdge,
    avgVelocity: area > 0 ? Q / area : 0,
    segments,
    maxPartialRatioPct,
    maxPartialIndex,
  };
}

// ---------------------------------------------------------------- 水位流量关系线

/**
 * 水位流量关系线查算（节点表线性内插）。
 * 超出节点范围返回 null，交由界面提示"超出关系线范围"。
 */
export function ratingDischarge(stage: number, points: RatingPoint[]): number | null {
  if (points.length === 0) return null;
  const sorted = [...points].sort((a, b) => a.stage - b.stage);
  if (stage < sorted[0]!.stage || stage > sorted[sorted.length - 1]!.stage) return null;
  for (let i = 0; i < sorted.length - 1; i++) {
    const p1 = sorted[i]!;
    const p2 = sorted[i + 1]!;
    if (stage >= p1.stage && stage <= p2.stage) {
      if (p2.stage === p1.stage) return p1.discharge;
      const t = (stage - p1.stage) / (p2.stage - p1.stage);
      return p1.discharge + t * (p2.discharge - p1.discharge);
    }
  }
  return sorted[sorted.length - 1]!.discharge;
}

/** 实测值与关系线值偏差百分比：|Q测 - Q线| / Q线 × 100 */
export function ratingDeviationPct(measuredQ: number, ratedQ: number | null): number | null {
  if (ratedQ === null || ratedQ === 0) return null;
  return (Math.abs(measuredQ - ratedQ) / ratedQ) * 100;
}

// ---------------------------------------------------------------- 规则校验

export interface ValidationIssue {
  level: 'error' | 'warning';
  code: string;
  message: string;
}

/** 单个测点的现场校验 */
export function validatePoint(
  p: { revolutions: number | null; duration: number | null },
  meter: { minRps: number | null; maxRps: number | null },
  settings: AppSettings,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (p.revolutions === null || p.duration === null) {
    issues.push({ level: 'error', code: 'point_empty', message: '转数或历时未填' });
    return issues;
  }
  if (p.duration < settings.minDurationSec) {
    issues.push({
      level: 'error',
      code: 'duration_short',
      message: `历时 ${p.duration}s 少于规定的 ${settings.minDurationSec}s`,
    });
  }
  if (p.duration > 0 && !rpsInRange(p.revolutions, p.duration, meter.minRps, meter.maxRps)) {
    issues.push({
      level: 'warning',
      code: 'rps_out_of_range',
      message: '转率超出流速仪检定范围，结果仅供参考',
    });
  }
  if (p.revolutions < 0 || p.duration < 0) {
    issues.push({ level: 'error', code: 'negative', message: '转数和历时不能为负' });
  }
  return issues;
}

export interface CompletenessInput {
  depth: number | null;
  method: PointMethod | null;
  pointCount: number;
  pointsComplete: boolean;
}

/** 垂线是否可以参与流量计算 */
export function verticalComplete(v: CompletenessInput): boolean {
  return (
    v.depth !== null &&
    v.depth > 0 &&
    v.method !== null &&
    v.pointsComplete &&
    v.pointCount === relativeDepthsFor(v.method).length
  );
}

export interface RuleCheckResult {
  issues: ValidationIssue[];
  /** 是否需要加测垂线（部分流量超比例） */
  needExtraVertical: boolean;
  /** 是否需要人工复核（关系线偏差超限） */
  needRatingReview: boolean;
}

/**
 * 完成测次前的规则检查：
 *  1. 每条垂线必须测完；
 *  2. 相邻垂线部分流量占比不得超过 maxPartialDischargePct%；
 *  3. 与关系线查算值偏差不得超过 maxRatingDeviationPct%。
 */
export function checkMeasurementRules(
  result: DischargeResult,
  verticals: CompletenessInput[],
  ratedQ: number | null,
  measuredQ: number,
  settings: AppSettings,
): RuleCheckResult {
  const issues: ValidationIssue[] = [];
  let needExtraVertical = false;
  let needRatingReview = false;

  verticals.forEach((v, i) => {
    if (!verticalComplete(v)) {
      issues.push({
        level: 'error',
        code: 'vertical_incomplete',
        message: `第 ${i + 1} 条垂线未测完（漏测水深或测点）`,
      });
    }
  });

  for (const s of result.segments) {
    const pct = result.Q > 0 ? (s.discharge / result.Q) * 100 : 0;
    if (pct > settings.maxPartialDischargePct) {
      needExtraVertical = true;
      issues.push({
        level: 'warning',
        code: 'partial_too_large',
        message:
          `${s.leftDistance.toFixed(1)}–${s.rightDistance.toFixed(1)}m 部分流量占比 ` +
          `${pct.toFixed(1)}% 超过 ${settings.maxPartialDischargePct}%，建议在其间加测垂线`,
      });
    }
  }

  const dev = ratingDeviationPct(measuredQ, ratedQ);
  if (dev !== null && dev > settings.maxRatingDeviationPct) {
    needRatingReview = true;
    issues.push({
      level: 'warning',
      code: 'rating_deviation',
      message:
        `实测流量与关系线查算值偏差 ${dev.toFixed(1)}%，` +
        `超过允许的 ${settings.maxRatingDeviationPct}%，请复核`,
    });
  }

  return { issues, needExtraVertical, needRatingReview };
}
