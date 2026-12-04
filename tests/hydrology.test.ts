import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../src/domain/settings';
import {
  checkMeasurementRules,
  computeDischarge,
  meterVelocity,
  pickMethod,
  planPoints,
  ratingDeviationPct,
  ratingDischarge,
  validatePoint,
  verticalMeanVelocity,
} from '../src/domain/hydrology';
import type { RatingPoint } from '../src/domain/types';

const settings = DEFAULT_SETTINGS;

describe('测法分档与布点', () => {
  it('按水深分档选择一/二/三/五点法', () => {
    expect(pickMethod(0.8, settings)).toBe('one');
    expect(pickMethod(1.5, settings)).toBe('two');
    expect(pickMethod(3.0, settings)).toBe('three');
    expect(pickMethod(6.0, settings)).toBe('five');
  });

  it('深水档改成三点法时 pickMethod 返回 three', () => {
    expect(pickMethod(6.0, { ...settings, deepMethod: 'three' })).toBe('three');
  });

  it('布点相对水深与绝对深度正确', () => {
    const pts = planPoints(3.0, 'three');
    expect(pts.map((p) => p.relativeDepth)).toEqual([0.2, 0.6, 0.8]);
    expect(pts.map((p) => p.absoluteDepth)).toEqual([0.6, 1.8, 2.4]);
  });

  it('一点法在 0.6h，五点法包含水面和河底', () => {
    expect(planPoints(0.9, 'one').map((p) => p.relativeDepth)).toEqual([0.6]);
    expect(planPoints(6, 'five').map((p) => p.relativeDepth)).toEqual([0, 0.2, 0.6, 0.8, 1]);
  });
});

describe('流速仪检定公式', () => {
  it('v = K·N/T + c', () => {
    // K=0.252, c=0.005, N=250, T=100 → 0.252*2.5+0.005
    expect(meterVelocity(250, 100, 0.252, 0.005)).toBeCloseTo(0.635, 6);
  });

  it('负 c 也成立', () => {
    expect(meterVelocity(100, 100, 0.25, -0.01)).toBeCloseTo(0.24, 6);
  });

  it('历时为 0 返回 NaN 而不是 Infinity', () => {
    expect(Number.isNaN(meterVelocity(10, 0, 0.25, 0))).toBe(true);
  });

  it('测点历时不足规定秒数时报错', () => {
    const issues = validatePoint(
      { revolutions: 100, duration: 60 },
      { minRps: null, maxRps: null },
      settings,
    );
    expect(issues.some((i) => i.code === 'duration_short')).toBe(true);
  });

  it('超出检定转率范围给 warning 而不是 error', () => {
    const issues = validatePoint(
      { revolutions: 300, duration: 100 }, // 3 r/s > 上限 2.5
      { minRps: 0.05, maxRps: 2.5 },
      settings,
    );
    const warn = issues.find((i) => i.code === 'rps_out_of_range');
    expect(warn?.level).toBe('warning');
  });
});

describe('垂线平均流速', () => {
  it('一点法就是 0.6h 流速', () => {
    expect(verticalMeanVelocity('one', [0.5])).toBe(0.5);
  });

  it('二点法算术平均', () => {
    expect(verticalMeanVelocity('two', [0.8, 0.4])).toBeCloseTo(0.6, 9);
  });

  it('三点法算术平均', () => {
    expect(verticalMeanVelocity('three', [0.9, 0.7, 0.5])).toBeCloseTo(0.7, 9);
  });

  it('五点法权重和为 1 且公式正确', () => {
    const v = verticalMeanVelocity('five', [1.0, 0.9, 0.7, 0.5, 0.2]);
    // (1 + 2.7 + 2.1 + 1.0 + 0.2)/10 = 0.7
    expect(v).toBeCloseTo(0.7, 9);
  });

  it('测点缺测返回 null', () => {
    expect(verticalMeanVelocity('two', [0.8, null])).toBeNull();
  });
});

describe('部分面积法', () => {
  // 渠化断面：水边 0~20，两条垂线在 5 和 15，水深均 2m，均速均 1m/s，α=0.7
  const points = [
    { distance: 5, depth: 2, meanVelocity: 1 },
    { distance: 15, depth: 2, meanVelocity: 1 },
  ];

  it('岸边部分乘岸边系数，中间部分梯形面积', () => {
    const r = computeDischarge(points, 0, 20, 0.7, 0.7);
    // 左岸：0.7 × (5/2) × 2 = 3.5
    // 中间：(2+2)/2 × 10 = 20
    // 右岸：0.7 × (5/2) × 2 = 3.5
    expect(r.area).toBeCloseTo(27, 9);
    expect(r.Q).toBeCloseTo(27, 9); // 均速处处为 1
    expect(r.width).toBe(20);
    expect(r.avgVelocity).toBeCloseTo(1, 9);
    expect(r.segments).toHaveLength(3);
    expect(r.segments[0]!.isBank).toBe(true);
    expect(r.segments[0]!.bankCoeff).toBe(0.7);
    expect(r.segments[1]!.isBank).toBe(false);
  });

  it('垂线乱序输入时按起点距排序计算', () => {
    const r = computeDischarge([...points].reverse(), 0, 20, 0.7, 0.7);
    expect(r.Q).toBeCloseTo(27, 9);
  });

  it('不同流速时中间部分用两垂线均速的平均', () => {
    const r = computeDischarge(
      [
        { distance: 5, depth: 2, meanVelocity: 1.2 },
        { distance: 15, depth: 2, meanVelocity: 0.8 },
      ],
      0,
      20,
      0.7,
      0.7,
    );
    // 左岸 q = 3.5 × 1.2 = 4.2
    // 中间 q = 20 × 1.0 = 20
    // 右岸 q = 3.5 × 0.8 = 2.8
    expect(r.Q).toBeCloseTo(27, 9);
  });

  it('最大部分流量占比被正确识别', () => {
    const r = computeDischarge(points, 0, 20, 0.7, 0.7);
    // 中间 20/27 = 74.1%
    expect(r.maxPartialRatioPct).toBeCloseTo((20 / 27) * 100, 6);
    expect(r.maxPartialIndex).toBe(1);
  });

  it('没有测完垂线时返回零值而不是抛异常', () => {
    const r = computeDischarge(
      [{ distance: 5, depth: 2, meanVelocity: null }],
      0,
      10,
      0.7,
      0.7,
    );
    expect(r.Q).toBe(0);
    expect(r.segments).toHaveLength(0);
  });
});

describe('水位流量关系线', () => {
  const curve: RatingPoint[] = [
    { stage: 100, discharge: 62 },
    { stage: 101, discharge: 118 },
    { stage: 102, discharge: 205 },
  ];

  it('节点上直接取值', () => {
    expect(ratingDischarge(101, curve)).toBe(118);
  });

  it('节点间线性内插', () => {
    expect(ratingDischarge(100.5, curve)).toBeCloseTo(90, 9);
  });

  it('超出范围返回 null', () => {
    expect(ratingDischarge(99, curve)).toBeNull();
    expect(ratingDischarge(103, curve)).toBeNull();
  });

  it('偏差百分比', () => {
    expect(ratingDeviationPct(110, 100)).toBeCloseTo(10, 9);
    expect(ratingDeviationPct(90, 100)).toBeCloseTo(10, 9);
  });
});

describe('测次规则检查', () => {
  const result = computeDischarge(
    [
      { distance: 5, depth: 2, meanVelocity: 1 },
      { distance: 15, depth: 2, meanVelocity: 1 },
    ],
    0,
    20,
    0.7,
    0.7,
  );

  const completeVertical = {
    depth: 2,
    method: 'two' as const,
    pointCount: 2,
    pointsComplete: true,
  };

  it('部分流量占比超限 → 提示加测垂线', () => {
    const check = checkMeasurementRules(
      result,
      [completeVertical, completeVertical],
      null,
      result.Q,
      settings,
    );
    expect(check.needExtraVertical).toBe(true);
    expect(check.issues.some((i) => i.code === 'partial_too_large')).toBe(true);
  });

  it('关系线偏差超限 → 标出复核', () => {
    const check = checkMeasurementRules(
      result,
      [completeVertical, completeVertical],
      50, // 关系线值
      27, // 实测值，偏差 46%
      settings,
    );
    expect(check.needRatingReview).toBe(true);
    expect(check.issues.some((i) => i.code === 'rating_deviation')).toBe(true);
  });

  it('垂线未测完产生 error 级问题', () => {
    const check = checkMeasurementRules(
      result,
      [completeVertical, { ...completeVertical, pointsComplete: false }],
      null,
      result.Q,
      settings,
    );
    expect(check.issues.some((i) => i.level === 'error' && i.code === 'vertical_incomplete')).toBe(true);
  });

  it('全部合规时无 issue（占比阈值按本站规定放宽，单独的占比规则见上一用例）', () => {
    // 构造占比均衡的断面：4 条等距等深等速垂线
    const balanced = computeDischarge(
      [
        { distance: 2, depth: 2, meanVelocity: 1 },
        { distance: 6, depth: 2, meanVelocity: 1 },
        { distance: 10, depth: 2, meanVelocity: 1 },
        { distance: 14, depth: 2, meanVelocity: 1 },
      ],
      0,
      16,
      0.7,
      0.7,
    );
    const relaxed = { ...settings, maxPartialDischargePct: 35 };
    const check = checkMeasurementRules(
      balanced,
      [completeVertical, completeVertical, completeVertical, completeVertical],
      balanced.Q, // 关系线值等于实测，偏差 0
      balanced.Q,
      relaxed,
    );
    expect(check.issues).toHaveLength(0);
  });
});
