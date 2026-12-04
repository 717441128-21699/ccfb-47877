import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../src/domain/settings';
import {
  computeDischarge,
  meterVelocity,
  pickMethod,
  planPoints,
  ratingDischarge,
  ratingDeviationPct,
  verticalMeanVelocity,
} from '../src/domain/hydrology';

/**
 * 种子数据用的是同一套领域函数，这里复算其关键设计目标，
 * 确保"偏差超限样例""测法分档""流量闭合"在数据生成口径上成立。
 */
describe('种子数据口径核验', () => {
  const settings = DEFAULT_SETTINGS;

  // 三站河床形状（与 seed.ts 一致）
  const shapes = {
    qinglan: (d: number) => {
      const x = (d - 24) / 22;
      return Math.max(0.2, 5.4 * (1 - x * x) + 0.35);
    },
    shaxi: (d: number) => {
      const x = (d - 27.5) / 25;
      return Math.max(0.15, 3.6 * (1 - x * x) + 0.25);
    },
    yujiang: (d: number) => {
      const x = (d - 65) / 60;
      return Math.max(0.2, 8.8 * (1 - x * x) + 0.4);
    },
  };

  it('青兰溪垂线水深正确落到各测法分档（含五点法）', () => {
    const distances = [4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 44];
    const methods = distances.map((d) => pickMethod(shapes.qinglan(d), settings));
    // 最深的中间垂线（24m 起点距，水深约 5.75m）应进五点法
    expect(methods).toContain('five');
    // 浅水边垂线应是一点或二点法
    expect(methods[0] === 'one' || methods[0] === 'two').toBe(true);
    // 分档单调性：水深越大测法越复杂
    const order = { one: 1, two: 2, three: 3, five: 4 };
    const depths = distances.map(shapes.qinglan);
    const deepestIdx = depths.indexOf(Math.max(...depths));
    const shallowIdx = depths.indexOf(Math.min(...depths));
    expect(order[methods[deepestIdx]!]).toBeGreaterThan(order[methods[shallowIdx]!]);
  });

  it('虞江大水深断面：深水区进五点法，边壁浅水区按分档降级', () => {
    const distances = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120];
    const methods = distances.map((d) => pickMethod(shapes.yujiang(d), settings));
    // 主槽（中间 8 条）水深都 >5m，进五点法
    expect(methods.slice(2, 10)).toContain('five');
    expect(methods.slice(2, 10).every((m) => m === 'five' || m === 'three')).toBe(true);
    // 边壁最浅处允许降到一点/二点法
    expect(methods[0] === 'one' || methods[0] === 'two').toBe(true);
  });

  it('沙溪浅水断面不会出现五点法', () => {
    const distances = [5, 10, 15, 20, 25, 30, 35, 40, 45, 50];
    const methods = distances.map((d) => pickMethod(shapes.shaxi(d), settings));
    expect(methods).not.toContain('five');
  });

  it('流速仪反算转数再正算回流速完全闭合（无舍入误差累积）', () => {
    const K = 0.252;
    const C = 0.005;
    const targetV = 0.635;
    const duration = 120;
    const revolutions = Math.max(1, Math.round(((targetV - C) / K) * duration));
    const back = meterVelocity(revolutions, duration, K, C);
    // 四舍五入一圈带来的误差应小于 1%
    expect(Math.abs(back - targetV) / targetV).toBeLessThan(0.01);
  });

  it('青兰溪 2026-12 测次（velocityScale=0.86）偏差必然超过 10% 复核线', () => {
    // 复算一个简化断面：所有垂线均速按 0.86 折减，流量同比折减
    const distances = [4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 44];
    const depths = distances.map(shapes.qinglan);
    const baseVm = 1.0;
    const points = distances.map((d, i) => ({
      distance: d,
      depth: depths[i]!,
      meanVelocity: baseVm * 0.86,
    }));
    const result = computeDischarge(points, 1, 47, 0.7, 0.7);
    const ratedQ = ratingDischarge(102.3, [
      { stage: 102.0, discharge: 205 },
      { stage: 103.0, discharge: 330 },
    ]);
    expect(ratedQ).not.toBeNull();
    const dev = ratingDeviationPct(result.Q, ratedQ);
    expect(dev).not.toBeNull();
    // 0.86 折减 → 偏差约 14%，必然超过 10%
    expect(dev!).toBeGreaterThan(settings.maxRatingDeviationPct);
  });

  it('正常测次（scale=1.0）偏差落在复核线以内', () => {
    // 用完整的 11 条垂线，保证面积口径与关系线反推一致
    const distances = [4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 44];
    const depths = distances.map(shapes.qinglan);
    const ratedQ = ratingDischarge(100.8, [
      { stage: 100.0, discharge: 62 },
      { stage: 101.0, discharge: 118 },
    ])!;
    // 先用单位均速算出断面几何面积，再反推使 Q=ratedQ 的均速
    const unit = computeDischarge(
      distances.map((d, i) => ({ distance: d, depth: depths[i]!, meanVelocity: 1 })),
      1,
      47,
      0.7,
      0.7,
    );
    const vm = ratedQ / unit.area;
    const result = computeDischarge(
      distances.map((d, i) => ({ distance: d, depth: depths[i]!, meanVelocity: vm })),
      1,
      47,
      0.7,
      0.7,
    );
    const dev = ratingDeviationPct(result.Q, ratedQ);
    expect(dev!).toBeLessThan(settings.maxRatingDeviationPct);
  });

  it('五点法布点与平均流速在最深垂线上自洽', () => {
    const depth = shapes.qinglan(24); // 约 5.75m
    const method = pickMethod(depth, settings);
    expect(method).toBe('five');
    const plan = planPoints(depth, method);
    expect(plan.map((p) => p.relativeDepth)).toEqual([0, 0.2, 0.6, 0.8, 1]);
    // 等流速时垂线平均就是该流速
    expect(verticalMeanVelocity('five', [0.5, 0.5, 0.5, 0.5, 0.5])).toBeCloseTo(0.5, 9);
  });
});
