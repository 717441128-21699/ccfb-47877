import type { AppSettings, PointMethod } from './types';

export const RELATIVE_DEPTH_LABEL: Record<string, string> = {
  '0': '水面',
  '0.2': '0.2h',
  '0.6': '0.6h',
  '0.8': '0.8h',
  '1': '河底',
};

export function relativeDepthLabel(rel: number): string {
  return RELATIVE_DEPTH_LABEL[String(rel)] ?? `${rel}h`;
}


/**
 * 规范参数默认值。
 * 依据《河流流量测验规范》GB 50179 常用规定设置，站内可在设置页调整。
 */
export const DEFAULT_SETTINGS: AppSettings = {
  // 水深分档（m）
  depthThresholdOne: 1.0,
  depthThresholdTwo: 2.0,
  depthThresholdThree: 5.0,
  deepMethod: 'five',
  // 测点历时
  minDurationSec: 100,
  // 部分流量占比 / 关系线偏差
  maxPartialDischargePct: 10,
  maxRatingDeviationPct: 10,
  // 岸边系数（斜坡岸边常用 0.67~0.75，取 0.70）
  defaultBankCoeff: 0.7,
};

/** 各测法的测点相对水深（0=水面，1=河底） */
export const POINT_LAYOUT: Record<PointMethod, number[]> = {
  one: [0.6],
  two: [0.2, 0.8],
  three: [0.2, 0.6, 0.8],
  five: [0.0, 0.2, 0.6, 0.8, 1.0],
};

/**
 * 五点法垂线平均流速权重（水面、0.2、0.6、0.8、河底）。
 * 即 vm = (v0.0 + 3·v0.2 + 3·v0.6 + 2·v0.8 + v1.0) / 10，
 * 由相对水深节点 0/0.2/0.6/0.8/1.0 上的梯形积分推得，权重和为 1。
 */
export const FIVE_POINT_WEIGHTS = [0.1, 0.3, 0.3, 0.2, 0.1];
