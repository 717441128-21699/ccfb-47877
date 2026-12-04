/**
 * 测验工作流：建测次 → 逐条垂线测深 → 按水深布点 → 记转数历时 →
 * 当场算流速 → 全部完成后算断面流量并做规则检查。
 */
import { newEntityId, upsertEntity, getMeasurement } from './dataService';
import { listPoints, listVerticals, getMeter, listRatingCurves } from './dataService';
import { getSection } from './dataService';
import { getDb } from '../db/database';
import { getSettings } from './appServices';
import type {
  AppSettings,
  Measurement,
  MeasurePoint,
  PointMethod,
  RatingPoint,
  Vertical,
} from '../domain/types';
import {
  checkMeasurementRules,
  computeDischarge,
  durationOk,
  fmt,
  meterVelocity,
  pickMethod,
  planPoints,
  ratingDeviationPct,
  ratingDischarge,
  verticalComplete,
  verticalMeanVelocity,
  type ValidationIssue,
} from '../domain/hydrology';

export interface NewMeasurementInput {
  stationId: string;
  sectionId: string;
  meterId: string;
  code: string;
  measuredAt: number;
  stage: number | null;
  leftEdgeDistance: number;
  rightEdgeDistance: number;
}

/** 新建测次，岸边系数默认取断面配置 */
export async function createMeasurement(input: NewMeasurementInput): Promise<Measurement> {
  const section = await getSection(input.sectionId);
  const entity: Measurement = {
    id: newEntityId('measurement'),
    stationId: input.stationId,
    sectionId: input.sectionId,
    meterId: input.meterId,
    code: input.code,
    measuredAt: input.measuredAt,
    stage: input.stage,
    leftEdgeDistance: input.leftEdgeDistance,
    rightEdgeDistance: input.rightEdgeDistance,
    leftBankCoeff: section?.leftBankCoeff ?? 0.7,
    rightBankCoeff: section?.rightBankCoeff ?? 0.7,
    status: 'in_progress',
    note: '',
    resultQ: null,
    resultArea: null,
    resultAvgVelocity: null,
    resultWidth: null,
    resultMaxPartialRatio: null,
    resultRatedQ: null,
    resultDeviationPct: null,
    reviewFlag: 0,
    revision: 1,
    baseRevision: 0,
    updatedAt: Date.now(),
    lastDeviceId: '',
    deleted: 0,
  };
  return upsertEntity('measurement', entity);
}

/** 增加一条垂线（按断面固定垂线或现场加测），仅给起点距，水深待现场测 */
export async function addVertical(
  measurementId: string,
  distance: number,
  sortOrder: number,
): Promise<Vertical> {
  const entity: Vertical = {
    id: newEntityId('vertical'),
    measurementId,
    distance,
    depth: null,
    method: null,
    meanVelocity: null,
    sortOrder,
    revision: 1,
    baseRevision: 0,
    updatedAt: Date.now(),
    lastDeviceId: '',
    deleted: 0,
  };
  return upsertEntity('vertical', entity);
}

/**
 * 录入/修改垂线水深：自动按分档给出测法并生成测点（空读数）。
 * 已有读数尽量保留（同相对水深的测点沿用转数/历时）。
 */
export async function setVerticalDepth(verticalId: string, depth: number): Promise<Vertical> {
  const settings = await getSettings();
  const vertical = await requireVertical(verticalId);
  const method: PointMethod = pickMethod(depth, settings);
  const plan = planPoints(depth, method);
  const oldPoints = await listPoints(verticalId);
  const db = await getDb();

  for (const [i, pp] of plan.entries()) {
    const old = oldPoints.find((p) => p.relativeDepth === pp.relativeDepth);
    const point: MeasurePoint = {
      id: old?.id ?? newEntityId('measurePoint'),
      verticalId,
      relativeDepth: pp.relativeDepth,
      depthAbsolute: pp.absoluteDepth,
      revolutions: old?.revolutions ?? null,
      duration: old?.duration ?? null,
      velocity: old?.velocity ?? null,
      sortOrder: i,
      revision: old?.revision ?? 1,
      baseRevision: old?.baseRevision ?? 0,
      updatedAt: Date.now(),
      lastDeviceId: old?.lastDeviceId ?? '',
      deleted: 0,
    };
    await upsertEntity('measurePoint', point);
  }
  // 水深变小导致测法降级时，清掉多余的旧测点（软删除）
  for (const old of oldPoints) {
    if (!plan.some((pp) => pp.relativeDepth === old.relativeDepth)) {
      await db.runAsync('UPDATE measure_points SET deleted = 1 WHERE id = ?', old.id);
    }
  }

  const next: Vertical = {
    ...vertical,
    depth,
    method,
    meanVelocity: null,
  };
  const saved = await upsertEntity('vertical', next);
  await recomputeVerticalVelocity(verticalId);
  return saved;
}

/** 人工改测法（规范允许现场根据实际情况调整），重新布点 */
export async function overrideVerticalMethod(
  verticalId: string,
  method: PointMethod,
): Promise<void> {
  const vertical = await requireVertical(verticalId);
  if (vertical.depth === null) throw new Error('请先测水深');
  const plan = planPoints(vertical.depth, method);
  const oldPoints = await listPoints(verticalId);
  const db = await getDb();
  for (const [i, pp] of plan.entries()) {
    const old = oldPoints.find((p) => p.relativeDepth === pp.relativeDepth);
    const point: MeasurePoint = {
      id: old?.id ?? newEntityId('measurePoint'),
      verticalId,
      relativeDepth: pp.relativeDepth,
      depthAbsolute: pp.absoluteDepth,
      revolutions: old?.revolutions ?? null,
      duration: old?.duration ?? null,
      velocity: old?.velocity ?? null,
      sortOrder: i,
      revision: old?.revision ?? 1,
      baseRevision: old?.baseRevision ?? 0,
      updatedAt: Date.now(),
      lastDeviceId: old?.lastDeviceId ?? '',
      deleted: 0,
    };
    await upsertEntity('measurePoint', point);
  }
  for (const old of oldPoints) {
    if (!plan.some((pp) => pp.relativeDepth === old.relativeDepth)) {
      await db.runAsync('UPDATE measure_points SET deleted = 1 WHERE id = ?', old.id);
    }
  }
  await upsertEntity('vertical', { ...vertical, method, meanVelocity: null });
  await recomputeVerticalVelocity(verticalId);
}

export interface PointReading {
  revolutions: number | null;
  duration: number | null;
}

/** 保存一个测点的转数/历时，并按流速仪检定公式当场算出流速 */
export async function savePointReading(
  pointId: string,
  reading: PointReading,
): Promise<MeasurePoint> {
  const db = await getDb();
  const row = await db.getFirstAsync<Record<string, unknown>>(
    'SELECT * FROM measure_points WHERE id = ? AND deleted = 0',
    pointId,
  );
  if (!row) throw new Error('测点不存在');
  const point = snakeToCamel(row) as unknown as MeasurePoint;
  const vertical = await requireVertical(point.verticalId);
  const measurement = await getMeasurement(vertical.measurementId);
  if (!measurement) throw new Error('测次不存在');
  const meter = await getMeter(measurement.meterId);
  if (!meter) throw new Error('流速仪不存在');

  const revolutions = reading.revolutions;
  const duration = reading.duration;
  let velocity: number | null = null;
  if (revolutions !== null && duration !== null && duration > 0) {
    velocity = meterVelocity(revolutions, duration, meter.formulaK, meter.formulaC);
  }

  const next: MeasurePoint = {
    ...point,
    revolutions,
    duration,
    velocity,
  };
  const saved = await upsertEntity('measurePoint', next);
  await recomputeVerticalVelocity(point.verticalId);
  return saved;
}

/** 现场校验单个测点（历时、检定范围等） */
export async function checkPoint(pointId: string): Promise<ValidationIssue[]> {
  const settings = await getSettings();
  const point = await requirePoint(pointId);
  const vertical = await requireVertical(point.verticalId);
  const measurement = await getMeasurement(vertical.measurementId);
  const meter = measurement ? await getMeter(measurement.meterId) : null;
  const { validatePoint } = await import('../domain/hydrology');
  return validatePoint(
    { revolutions: point.revolutions, duration: point.duration },
    { minRps: meter?.minRps ?? null, maxRps: meter?.maxRps ?? null },
    settings,
  );
}

/** 重算一条垂线的平均流速（测点不全则为 null） */
export async function recomputeVerticalVelocity(verticalId: string): Promise<number | null> {
  const vertical = await requireVertical(verticalId);
  if (!vertical.method) return null;
  const points = await listPoints(verticalId);
  const ordered = [...points].sort((a, b) => a.sortOrder - b.sortOrder);
  const velocities = ordered.map((p) => p.velocity);
  const mean = verticalMeanVelocity(vertical.method, velocities);
  if (mean !== vertical.meanVelocity) {
    await upsertEntity('vertical', { ...vertical, meanVelocity: mean });
  }
  return mean;
}

export interface MeasurementDetail {
  measurement: Measurement;
  verticals: Vertical[];
}

export async function getMeasurementDetail(measurementId: string): Promise<MeasurementDetail> {
  const measurement = await getMeasurement(measurementId);
  if (!measurement) throw new Error('测次不存在');
  const verticals = await listVerticals(measurementId);
  return { measurement, verticals };
}

export interface LiveDischarge {
  Q: number;
  area: number;
  width: number;
  avgVelocity: number;
  maxPartialRatioPct: number;
  ratedQ: number | null;
  deviationPct: number | null;
  completeVerticals: number;
  totalVerticals: number;
}

/** 现场实时试算（未完成也能看当前流量估计值） */
export async function computeLiveDischarge(measurementId: string): Promise<LiveDischarge> {
  const { measurement, verticals } = await getMeasurementDetail(measurementId);
  const input = verticals.map((v) => ({
    distance: v.distance,
    depth: v.depth ?? 0,
    meanVelocity: v.meanVelocity,
  }));
  const result = computeDischarge(
    input,
    measurement.leftEdgeDistance,
    measurement.rightEdgeDistance,
    measurement.leftBankCoeff,
    measurement.rightBankCoeff,
  );
  const { ratedQ, deviationPct } = await resolveRating(measurement);
  return {
    Q: result.Q,
    area: result.area,
    width: result.width,
    avgVelocity: result.avgVelocity,
    maxPartialRatioPct: result.maxPartialRatioPct,
    ratedQ,
    deviationPct,
    completeVerticals: verticals.filter((v) =>
      verticalComplete({
        depth: v.depth,
        method: v.method,
        pointCount: 0,
        pointsComplete: v.meanVelocity !== null,
      }),
    ).length,
    totalVerticals: verticals.length,
  };
}

export interface FinishResult {
  measurement: Measurement;
  issues: ValidationIssue[];
  needExtraVertical: boolean;
  needRatingReview: boolean;
}

/**
 * 完成测次：校验完整性 → 计算最终流量/面积/平均流速/水面宽 →
 * 规则检查（部分流量占比、关系线偏差）→ 写结果缓存。
 * 有 error 级问题时拒绝完成。
 */
export async function finishMeasurement(measurementId: string): Promise<FinishResult> {
  const settings = await getSettings();
  const { measurement, verticals } = await getMeasurementDetail(measurementId);

  const pointsByVertical = await Promise.all(verticals.map((v) => listPoints(v.id)));
  const completeness = verticals.map((v, i) => ({
    depth: v.depth,
    method: v.method,
    pointCount: pointsByVertical[i]!.length,
    pointsComplete: pointsByVertical[i]!.every(
      (p) => p.revolutions !== null && p.duration !== null && durationOk(p.duration, settings),
    ),
  }));

  const input = verticals.map((v, i) => ({
    distance: v.distance,
    depth: v.depth ?? 0,
    meanVelocity: verticalComplete(completeness[i]!) ? v.meanVelocity : null,
  }));
  const result = computeDischarge(
    input,
    measurement.leftEdgeDistance,
    measurement.rightEdgeDistance,
    measurement.leftBankCoeff,
    measurement.rightBankCoeff,
  );
  const { ratedQ, deviationPct } = await resolveRating(measurement);
  const rules = checkMeasurementRules(
    result,
    completeness,
    ratedQ,
    result.Q,
    settings,
  );

  const hasError = rules.issues.some((i) => i.level === 'error');
  const next: Measurement = {
    ...measurement,
    status: hasError ? 'in_progress' : 'completed',
    resultQ: result.Q,
    resultArea: result.area,
    resultAvgVelocity: result.avgVelocity,
    resultWidth: result.width,
    resultMaxPartialRatio: result.maxPartialRatioPct,
    resultRatedQ: ratedQ,
    resultDeviationPct: deviationPct,
    reviewFlag: rules.needRatingReview ? 1 : 0,
  };
  const saved = await upsertEntity('measurement', next);
  return {
    measurement: saved,
    issues: rules.issues,
    needExtraVertical: rules.needExtraVertical,
    needRatingReview: rules.needRatingReview,
  };
}

/** 已完成的测次重新打开（允许补测修正） */
export async function reopenMeasurement(measurementId: string): Promise<Measurement> {
  const m = await getMeasurement(measurementId);
  if (!m) throw new Error('测次不存在');
  return upsertEntity('measurement', { ...m, status: 'in_progress' });
}

// ---------------------------------------------------------------- 内部工具

async function resolveRating(
  measurement: Measurement,
): Promise<{ ratedQ: number | null; deviationPct: number | null }> {
  if (measurement.stage === null) return { ratedQ: null, deviationPct: null };
  const curves = await listRatingCurves(measurement.stationId);
  if (curves.length === 0) return { ratedQ: null, deviationPct: null };
  const curve = [...curves].sort((a, b) => b.updatedAt - a.updatedAt)[0]!;
  let points: RatingPoint[] = [];
  try {
    points = JSON.parse(curve.pointsJson) as RatingPoint[];
  } catch {
    points = [];
  }
  const ratedQ = ratingDischarge(measurement.stage, points);
  const deviationPct =
    measurement.resultQ !== null ? ratingDeviationPct(measurement.resultQ, ratedQ) : null;
  return { ratedQ, deviationPct };
}

async function requireVertical(id: string): Promise<Vertical> {
  const db = await getDb();
  const row = await db.getFirstAsync<Record<string, unknown>>(
    'SELECT * FROM verticals WHERE id = ? AND deleted = 0',
    id,
  );
  if (!row) throw new Error('垂线不存在');
  return snakeToCamel(row) as unknown as Vertical;
}

async function requirePoint(id: string): Promise<MeasurePoint> {
  const db = await getDb();
  const row = await db.getFirstAsync<Record<string, unknown>>(
    'SELECT * FROM measure_points WHERE id = ? AND deleted = 0',
    id,
  );
  if (!row) throw new Error('测点不存在');
  return snakeToCamel(row) as unknown as MeasurePoint;
}

function snakeToCamel(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    out[k.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())] = v;
  }
  return out;
}

/** UI 辅助：把实时结果格式化成展示文本 */
export function summarizeLive(live: LiveDischarge): string {
  return `流量 ${fmt(live.Q)} m³/s｜面积 ${fmt(live.area)} m²｜均速 ${fmt(live.avgVelocity)} m/s｜水面宽 ${fmt(live.width)} m`;
}

export type { AppSettings };
