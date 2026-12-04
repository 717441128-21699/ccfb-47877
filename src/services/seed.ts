/**
 * 演示数据（虚构的青山县水文站网）：
 *  - 3 个测站、各站测验断面及固定垂线（起点距）
 *  - 4 台流速仪及检定公式 v = K·N/T + c
 *  - 各站水位流量关系线
 *  - 一个汛期（2026 年 6–8 月）的实测测次，含一条进行中的测次
 *
 * 数据用确定性的幂律流速剖面生成，转数/历时与检定公式反算一致，
 * 因此重算流量能闭合，规则检查也能演示出"超比例/偏差超限"的告警样例。
 */
import { getDb, withTransaction } from '../db/database';
import { TABLES, upsertEntity } from '../db/repository';
import { getMockServer, refreshOnlineCache } from './appServices';
import { computeDischarge, meterVelocity, planPoints, pickMethod, ratingDischarge } from '../domain/hydrology';
import { DEFAULT_SETTINGS } from '../domain/settings';
import type {
  CurrentMeter,
  EntityType,
  Measurement,
  MeasurePoint,
  RatingCurve,
  RatingPoint,
  Section,
  SectionVertical,
  Station,
  Vertical,
} from '../domain/types';
import { SYNCED_ENTITY_TYPES } from '../domain/types';

/** 可复现的伪随机数（mulberry32） */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DAY = 24 * 3600 * 1000;
const at = (m: number, d: number, h: number) =>
  Date.UTC(2026, m - 1, d, h, 0, 0);

// ---------------------------------------------------------------- 静态主数据

interface StationSeed {
  station: Omit<Station, 'id' | keyof import('../domain/types').SyncFields> & { id: string };
  section: (Omit<Section, 'id' | 'stationId' | keyof import('../domain/types').SyncFields> & { id: string });
  /** 固定垂线起点距 m */
  distances: number[];
  leftEdge: number;
  rightEdge: number;
  /** 河床形状参数：在给定起点距上的水深函数 */
  depthAt: (d: number) => number;
  meters: Array<Omit<CurrentMeter, 'id' | 'stationId' | keyof import('../domain/types').SyncFields> & { id: string }>;
  rating: RatingPoint[];
  ratingId: string;
}

const STATIONS: StationSeed[] = [
  {
    station: {
      id: 'sta-qinglan',
      name: '青兰溪水文站',
      code: '70103500',
      riverName: '青兰溪',
      location: '青山县清溪镇青兰村',
    },
    section: { id: 'sec-qinglan-base', name: '基本水尺断面', leftBankCoeff: 0.7, rightBankCoeff: 0.7 },
    distances: [4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 44],
    leftEdge: 1,
    rightEdge: 47,
    // 复式河床：中间深、两侧浅
    depthAt: (d) => {
      const x = (d - 24) / 22;
      return Math.max(0.2, 5.4 * (1 - x * x) + 0.35);
    },
    meters: [
      {
        id: 'mtr-ls25-1',
        serialNo: 'LS25-3A-0612',
        formulaK: 0.252,
        formulaC: 0.005,
        minRps: 0.05,
        maxRps: 2.5,
        calibrationDate: at(3, 12, 9),
        note: '2026 年 3 月送检合格',
      },
      {
        id: 'mtr-ls25-2',
        serialNo: 'LS25-1-0287',
        formulaK: 0.248,
        formulaC: 0.012,
        minRps: 0.04,
        maxRps: 2.2,
        calibrationDate: at(2, 20, 9),
        note: '低速性能好，枯水常用',
      },
    ],
    rating: [
      { stage: 98.0, discharge: 8 },
      { stage: 99.0, discharge: 28 },
      { stage: 100.0, discharge: 62 },
      { stage: 101.0, discharge: 118 },
      { stage: 102.0, discharge: 205 },
      { stage: 103.0, discharge: 330 },
      { stage: 104.0, discharge: 488 },
    ],
    ratingId: 'rc-qinglan-2026',
  },
  {
    station: {
      id: 'sta-shaxi',
      name: '沙溪水文站',
      code: '70104200',
      riverName: '沙溪',
      location: '青山县沙溪镇桥头',
    },
    section: { id: 'sec-shaxi-base', name: '基本断面', leftBankCoeff: 0.67, rightBankCoeff: 0.75 },
    distances: [5, 10, 15, 20, 25, 30, 35, 40, 45, 50],
    leftEdge: 2,
    rightEdge: 53,
    depthAt: (d) => {
      const x = (d - 27.5) / 25;
      return Math.max(0.15, 3.6 * (1 - x * x) + 0.25);
    },
    meters: [
      {
        id: 'mtr-ls10-1',
        serialNo: 'LS10-2-1156',
        formulaK: 0.256,
        formulaC: 0.008,
        minRps: 0.06,
        maxRps: 2.8,
        calibrationDate: at(4, 2, 9),
        note: '旋桨式，浅水适用',
      },
    ],
    rating: [
      { stage: 52.5, discharge: 5 },
      { stage: 53.0, discharge: 18 },
      { stage: 53.5, discharge: 42 },
      { stage: 54.0, discharge: 82 },
      { stage: 54.5, discharge: 142 },
      { stage: 55.0, discharge: 225 },
      { stage: 55.5, discharge: 330 },
    ],
    ratingId: 'rc-shaxi-2026',
  },
  {
    station: {
      id: 'sta-yujiang',
      name: '虞江水文站',
      code: '70105100',
      riverName: '虞江',
      location: '青山县虞江镇轮渡码头',
    },
    section: { id: 'sec-yujiang-base', name: '基本水尺断面', leftBankCoeff: 0.7, rightBankCoeff: 0.7 },
    distances: [10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120],
    leftEdge: 3,
    rightEdge: 127,
    depthAt: (d) => {
      const x = (d - 65) / 60;
      return Math.max(0.2, 8.8 * (1 - x * x) + 0.4);
    },
    meters: [
      {
        id: 'mtr-ls25-3',
        serialNo: 'LS25-3A-0731',
        formulaK: 0.25,
        formulaC: 0.004,
        minRps: 0.05,
        maxRps: 2.6,
        calibrationDate: at(3, 25, 9),
        note: '大河深水断面专用',
      },
      {
        id: 'mtr-ls25-4',
        serialNo: 'LS25-1-0302',
        formulaK: 0.249,
        formulaC: 0.01,
        minRps: 0.04,
        maxRps: 2.3,
        calibrationDate: at(1, 15, 9),
        note: '备用仪器',
      },
    ],
    rating: [
      { stage: 21.0, discharge: 40 },
      { stage: 22.0, discharge: 130 },
      { stage: 23.0, discharge: 290 },
      { stage: 24.0, discharge: 540 },
      { stage: 25.0, discharge: 880 },
      { stage: 26.0, discharge: 1320 },
      { stage: 27.0, discharge: 1850 },
    ],
    ratingId: 'rc-yujiang-2026',
  },
];

// 各站基础水位（用于把河床高程换算成水位）
const BASE_STAGE: Record<string, number> = {
  'sta-qinglan': 101.2,
  'sta-shaxi': 54.1,
  'sta-yujiang': 24.2,
};

// 汛期测次计划：站、日期、水位级（决定流速大小）
interface MeasPlan {
  stationId: string;
  meterId: string;
  code: string;
  time: number;
  stage: number;
  /** 流速强度系数，制造一次明显偏离关系线的测次 */
  velocityScale: number;
}

const PLANS: MeasPlan[] = [
  { stationId: 'sta-qinglan', meterId: 'mtr-ls25-1', code: '2026-06', time: at(6, 9, 8), stage: 100.8, velocityScale: 1.0 },
  { stationId: 'sta-qinglan', meterId: 'mtr-ls25-2', code: '2026-09', time: at(6, 24, 7), stage: 101.6, velocityScale: 1.02 },
  { stationId: 'sta-qinglan', meterId: 'mtr-ls25-1', code: '2026-12', time: at(7, 8, 9), stage: 102.3, velocityScale: 0.86 }, // 偏差超限样例
  { stationId: 'sta-qinglan', meterId: 'mtr-ls25-1', code: '2026-15', time: at(7, 27, 6), stage: 101.1, velocityScale: 1.0 },
  { stationId: 'sta-shaxi', meterId: 'mtr-ls10-1', code: '2026-04', time: at(6, 15, 8), stage: 54.2, velocityScale: 1.0 },
  { stationId: 'sta-shaxi', meterId: 'mtr-ls10-1', code: '2026-07', time: at(7, 19, 7), stage: 54.7, velocityScale: 0.97 },
  { stationId: 'sta-yujiang', meterId: 'mtr-ls25-3', code: '2026-05', time: at(6, 20, 9), stage: 24.6, velocityScale: 1.0 },
  { stationId: 'sta-yujiang', meterId: 'mtr-ls25-3', code: '2026-08', time: at(8, 3, 8), stage: 25.4, velocityScale: 1.01 },
  // 进行中的测次（青兰溪，已测到一半，供现场流程演示）
  { stationId: 'sta-qinglan', meterId: 'mtr-ls25-1', code: '2026-18', time: at(8, 12, 7), stage: 101.4, velocityScale: 1.0 },
];

// ---------------------------------------------------------------- 写入

function syncBase<T extends object>(entity: T, id: string): T & {
  revision: number;
  baseRevision: number;
  updatedAt: number;
  lastDeviceId: string;
  deleted: 0;
} {
  return {
    ...entity,
    revision: 1,
    baseRevision: 1, // 种子数据视为"已与服务端对齐"
    updatedAt: at(5, 1, 8),
    lastDeviceId: 'dev-seed',
    deleted: 0 as const,
  } as T & {
    revision: number;
    baseRevision: number;
    updatedAt: number;
    lastDeviceId: string;
    deleted: 0;
  };
}

/** 幂等：已种过就跳过 */
export async function isSeeded(): Promise<boolean> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM stations');
  return (row?.n ?? 0) > 0;
}

export async function seedDemoData(): Promise<{ measurements: number }> {
  if (await isSeeded()) return { measurements: 0 };
  const rand = rng(20260812);
  let measurementCount = 0;

  // 全部本地写入放在一个事务里，避免 wa-sqlite web 端逐条 worker 往返
  await withTransaction(async () => {
  for (const s of STATIONS) {
    // 测站
    await upsertEntity('station', syncBase(s.station, s.station.id), { skipOutbox: true });

    // 断面
    const section: Section = {
      id: s.section.id,
      stationId: s.station.id,
      name: s.section.name,
      leftBankCoeff: s.section.leftBankCoeff,
      rightBankCoeff: s.section.rightBankCoeff,
      revision: 1, baseRevision: 1, updatedAt: at(5, 1, 8), lastDeviceId: 'dev-seed', deleted: 0,
    };
    await upsertEntity('section', section, { skipOutbox: true });

    // 固定垂线
    for (let i = 0; i < s.distances.length; i++) {
      const sv: SectionVertical = {
        id: `sv-${s.station.id}-${i}`,
        sectionId: section.id,
        distance: s.distances[i]!,
        sortOrder: i,
        revision: 1, baseRevision: 1, updatedAt: at(5, 1, 8), lastDeviceId: 'dev-seed', deleted: 0,
      };
      await upsertEntity('sectionVertical', sv, { skipOutbox: true });
    }

    // 流速仪
    for (const m of s.meters) {
      const meter: CurrentMeter = {
        ...m,
        stationId: s.station.id,
        revision: 1, baseRevision: 1, updatedAt: at(5, 1, 8), lastDeviceId: 'dev-seed', deleted: 0,
      };
      await upsertEntity('currentMeter', meter, { skipOutbox: true });
    }

    // 关系线
    const curve: RatingCurve = {
      id: s.ratingId,
      stationId: s.station.id,
      name: '2026 年汛期临时曲线',
      pointsJson: JSON.stringify(s.rating),
      validFrom: at(5, 1, 8),
      revision: 1, baseRevision: 1, updatedAt: at(5, 1, 8), lastDeviceId: 'dev-seed', deleted: 0,
    };
    await upsertEntity('ratingCurve', curve, { skipOutbox: true });
  }

  // 测次
  for (const plan of PLANS) {
    const seed = STATIONS.find((x) => x.station.id === plan.stationId)!;
    const meter = seed.meters.find((m) => m.id === plan.meterId)!;
    const isInProgress = plan.code === '2026-18';

    const measurementId = `meas-${plan.stationId}-${plan.code}`;
    const depths = seed.distances.map((d) => Number(seed.depthAt(d).toFixed(2)));
    // 水面流速参考：由关系线流量反推一个合理量级，再按垂线位置分配
    const ratedQ = ratingDischarge(plan.stage, seed.rating) ?? 50;
    const approxArea = depths.reduce((sum, h, i) => {
      const left = i === 0 ? seed.leftEdge : seed.distances[i - 1]!;
      const right = seed.distances[i]!;
      return sum + ((i === 0 ? depths[0]! : depths[i - 1]!) + h) / 2 * (right - left);
    }, 0);
    const surfaceRef = ((ratedQ / Math.max(approxArea, 1)) * plan.velocityScale) / 0.85;

    const verticals: Vertical[] = [];
    const allPoints: MeasurePoint[] = [];
    const inputForQ: Array<{ distance: number; depth: number; meanVelocity: number | null }> = [];

    seed.distances.forEach((distance, vi) => {
      const depth = depths[vi]!;
      const method = pickMethod(depth, DEFAULT_SETTINGS);
      const planPts = planPoints(depth, method);
      const verticalId = `vt-${measurementId}-${vi}`;

      // 进行中的测次：前 5 条测完，第 6 条只测了水深（未布点读数），其余未测
      const notMeasuredYet = isInProgress && vi > 5;
      const depthOnly = isInProgress && vi === 5;
      const pointVels: number[] = [];

      if (!notMeasuredYet && !depthOnly) {
        planPts.forEach((pp, pi) => {
          const pointId = `mp-${measurementId}-${vi}-${pi}`;
          // 幂律剖面：v(rel) = vSurf · (1 - 0.32·rel^2)，rel=相对水深
          const profile = 1 - 0.32 * pp.relativeDepth * pp.relativeDepth;
          const jitter = 0.97 + rand() * 0.06;
          const v = Math.max(0.05, surfaceRef * profile * jitter);
          pointVels.push(v);
          // 由检定公式反算转数：N = (v - c) / K · T，历时取 100~130s 整数
          const duration = 100 + Math.floor(rand() * 31);
          const revolutions = Math.max(1, Math.round(((v - meter.formulaC) / meter.formulaK) * duration));
          // 用公式正算回流速，保证与 App 计算完全一致
          const velocity = meterVelocity(revolutions, duration, meter.formulaK, meter.formulaC);
          allPoints.push({
            id: pointId, verticalId, relativeDepth: pp.relativeDepth,
            depthAbsolute: pp.absoluteDepth, revolutions, duration, velocity,
            sortOrder: pi,
            revision: 1, baseRevision: 1, updatedAt: plan.time, lastDeviceId: 'dev-seed', deleted: 0,
          });
        });
      }

      let meanVelocity: number | null = null;
      if (!notMeasuredYet && !depthOnly && pointVels.length === planPts.length) {
        // 与 App 同口径：用正算回的流速按测法平均
        const vels = allPoints
          .filter((p) => p.verticalId === verticalId)
          .sort((a, b) => a.sortOrder - b.sortOrder)
          .map((p) => p.velocity) as number[];
        meanVelocity = averageByMethod(method, vels);
      }
      verticals.push({
        id: verticalId, measurementId, distance,
        depth: notMeasuredYet ? null : depth,
        method: notMeasuredYet ? null : method,
        meanVelocity,
        sortOrder: vi,
        revision: 1, baseRevision: 1, updatedAt: plan.time, lastDeviceId: 'dev-seed', deleted: 0,
      });
      inputForQ.push({ distance, depth: notMeasuredYet ? 0 : depth, meanVelocity });
    });

    const result = computeDischarge(
      inputForQ,
      seed.leftEdge,
      seed.rightEdge,
      seed.section.leftBankCoeff,
      seed.section.rightBankCoeff,
    );
    const ratedQHere = ratingDischarge(plan.stage, seed.rating);
    const deviation =
      ratedQHere && ratedQHere > 0
        ? (Math.abs(result.Q - ratedQHere) / ratedQHere) * 100
        : null;

    const measurement: Measurement = {
      id: measurementId,
      stationId: plan.stationId,
      sectionId: seed.section.id,
      meterId: meter.id,
      code: plan.code,
      measuredAt: plan.time,
      stage: plan.stage,
      leftEdgeDistance: seed.leftEdge,
      rightEdgeDistance: seed.rightEdge,
      leftBankCoeff: seed.section.leftBankCoeff,
      rightBankCoeff: seed.section.rightBankCoeff,
      status: isInProgress ? 'in_progress' : 'completed',
      note: isInProgress ? '洪水过程测验，进行中' : '',
      resultQ: isInProgress ? null : result.Q,
      resultArea: isInProgress ? null : result.area,
      resultAvgVelocity: isInProgress ? null : result.avgVelocity,
      resultWidth: isInProgress ? null : result.width,
      resultMaxPartialRatio: isInProgress ? null : result.maxPartialRatioPct,
      resultRatedQ: isInProgress ? null : ratedQHere,
      resultDeviationPct: isInProgress ? null : deviation,
      reviewFlag: !isInProgress && deviation !== null && deviation > DEFAULT_SETTINGS.maxRatingDeviationPct ? 1 : 0,
      revision: 1, baseRevision: 1, updatedAt: plan.time, lastDeviceId: 'dev-seed', deleted: 0,
    };
    await upsertEntity('measurement', measurement, { skipOutbox: true });
    for (const v of verticals) await upsertEntity('vertical', v, { skipOutbox: true });
    for (const p of allPoints) await upsertEntity('measurePoint', p, { skipOutbox: true });
    measurementCount += 1;
  }
  });

  // 种子数据同时写入模拟后台（视为已同步的基线版本）
  await pushSeedToServer();
  return { measurements: measurementCount };
}

function averageByMethod(method: import('../domain/types').PointMethod, v: number[]): number {
  switch (method) {
    case 'one':
      return v[0]!;
    case 'two':
      return (v[0]! + v[1]!) / 2;
    case 'three':
      return (v[0]! + v[1]! + v[2]!) / 3;
    case 'five':
      return 0.1 * v[0]! + 0.3 * v[1]! + 0.3 * v[2]! + 0.2 * v[3]! + 0.1 * v[4]!;
  }
}

/** 把本地种子行原样灌进模拟后台，保证后续推送的 baseRevision 对得上 */
async function pushSeedToServer(): Promise<void> {
  await refreshOnlineCache();
  const server = getMockServer();
  const db = await getDb();
  const batch: Array<{ type: EntityType; row: Record<string, unknown> }> = [];
  for (const type of SYNCED_ENTITY_TYPES) {
    const def = TABLES[type];
    const rows = await db.getAllAsync<Record<string, unknown>>(`SELECT * FROM ${def.table}`);
    for (const row of rows) batch.push({ type, row });
  }
  await server.seedRows(batch as never);
}
