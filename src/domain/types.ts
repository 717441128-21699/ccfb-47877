/**
 * 全局领域模型 —— 测站、断面、流速仪、测次、垂线、测点。
 * 所有需要同步的实体都带 SyncFields；设置类数据仅存本机。
 */

export type ISOTime = number; // epoch 毫秒

/** 同步公共字段 */
export interface SyncFields {
  /** 本机当前版本号，每次保存 +1 */
  revision: number;
  /** 本次编辑所基于的版本号；推送到服务端时用于冲突检测 */
  baseRevision: number;
  updatedAt: ISOTime;
  /** 最后修改该记录的设备 ID */
  lastDeviceId: string;
  /** 软删除标记：0 正常，1 已删除 */
  deleted: 0 | 1;
}

export type EntityType =
  | 'station'
  | 'section'
  | 'sectionVertical'
  | 'currentMeter'
  | 'ratingCurve'
  | 'measurement'
  | 'vertical'
  | 'measurePoint';

export const SYNCED_ENTITY_TYPES: EntityType[] = [
  'station',
  'section',
  'sectionVertical',
  'currentMeter',
  'ratingCurve',
  'measurement',
  'vertical',
  'measurePoint',
];

/** 水文测站 */
export interface Station extends SyncFields {
  id: string;
  name: string;
  /** 站码 */
  code: string;
  /** 河名 */
  riverName: string;
  location: string;
}

/** 测验断面 */
export interface Section extends SyncFields {
  id: string;
  stationId: string;
  name: string;
  /** 默认左岸岸边系数 α */
  leftBankCoeff: number;
  /** 默认右岸岸边系数 α */
  rightBankCoeff: number;
}

/** 断面固定垂线（按起点距布置，测验时可临时加测） */
export interface SectionVertical extends SyncFields {
  id: string;
  sectionId: string;
  /** 起点距（m） */
  distance: number;
  sortOrder: number;
}

/** 流速仪，检定公式 v = K·(N/T) + c */
export interface CurrentMeter extends SyncFields {
  id: string;
  /** null 表示局里调拨的通用仪器，不专属某个站 */
  stationId: string | null;
  /** 仪器编号 */
  serialNo: string;
  formulaK: number;
  formulaC: number;
  /** 检定适用转率范围（r/s），超出给警告 */
  minRps: number | null;
  maxRps: number | null;
  calibrationDate: ISOTime | null;
  note: string;
}

/** 水位流量关系线一个节点 */
export interface RatingPoint {
  /** 水位 m */
  stage: number;
  /** 对应流量 m³/s */
  discharge: number;
}

/** 水位流量关系线（节点表，线性内插） */
export interface RatingCurve extends SyncFields {
  id: string;
  stationId: string;
  name: string;
  /** 节点 JSON 字符串，按水位升序 */
  pointsJson: string;
  validFrom: ISOTime | null;
}

export type MeasurementStatus = 'in_progress' | 'completed';

/** 一次测流（测次） */
export interface Measurement extends SyncFields {
  id: string;
  stationId: string;
  sectionId: string;
  meterId: string;
  /** 测次编号，如 2026-03 */
  code: string;
  /** 测验时刻 */
  measuredAt: ISOTime;
  /** 水位 m */
  stage: number | null;
  /** 左岸水边起点距 m */
  leftEdgeDistance: number;
  /** 右岸水边起点距 m */
  rightEdgeDistance: number;
  leftBankCoeff: number;
  rightBankCoeff: number;
  status: MeasurementStatus;
  note: string;

  // —— 计算结果缓存（完成测验时写入）——
  resultQ: number | null;
  resultArea: number | null;
  resultAvgVelocity: number | null;
  resultWidth: number | null;
  resultMaxPartialRatio: number | null;
  resultRatedQ: number | null;
  resultDeviationPct: number | null;
  /** 复核标记：0 正常，1 已标出需复核 */
  reviewFlag: 0 | 1;
}

export type PointMethod = 'one' | 'two' | 'three' | 'five';

export const METHOD_LABEL: Record<PointMethod, string> = {
  one: '一点法',
  two: '二点法',
  three: '三点法',
  five: '五点法',
};

/** 测流垂线 */
export interface Vertical extends SyncFields {
  id: string;
  measurementId: string;
  /** 起点距 m */
  distance: number;
  /** 水深 m，null 表示尚未测深 */
  depth: number | null;
  /** 采用的测法，水深确定后自动给出，可人工改 */
  method: PointMethod | null;
  /** 垂线平均流速 m/s（计算缓存） */
  meanVelocity: number | null;
  sortOrder: number;
}

/** 垂线上的一个测点 */
export interface MeasurePoint extends SyncFields {
  id: string;
  verticalId: string;
  /** 相对水深：0 水面 / 0.2 / 0.6 / 0.8 / 1.0 河底 */
  relativeDepth: number;
  /** 仪器下放深度 m（相对水深 × 垂线水深） */
  depthAbsolute: number | null;
  /** 总转数 N */
  revolutions: number | null;
  /** 历时 T（秒） */
  duration: number | null;
  /** 测点流速 m/s（计算缓存） */
  velocity: number | null;
  sortOrder: number;
}

/** 本机设置（不同步） */
export interface AppSettings {
  /** 水深 < 该值用一点法（m） */
  depthThresholdOne: number;
  /** 水深 < 该值用二点法（m） */
  depthThresholdTwo: number;
  /** 水深 < 该值用三点法，否则用 deepMethod */
  depthThresholdThree: number;
  /** 大水深时采用的测法 */
  deepMethod: Extract<PointMethod, 'three' | 'five'>;
  /** 每个测点最短历时（秒） */
  minDurationSec: number;
  /** 相邻垂线部分流量占全断面比例上限（%） */
  maxPartialDischargePct: number;
  /** 实测流量与关系线查算值允许偏差（%） */
  maxRatingDeviationPct: number;
  /** 默认岸边系数 */
  defaultBankCoeff: number;
}

/** 待上传队列中的一条记录 */
export interface SyncOutbox {
  id: string;
  entityType: EntityType;
  entityId: string;
  createdAt: ISOTime;
  attempts: number;
  lastError: string | null;
}

export type ConflictStatus = 'open' | 'resolved';

/** 同步冲突记录（同一测次两台手机都改过） */
export interface SyncConflict {
  id: string;
  entityType: EntityType;
  entityId: string;
  /** 本机版本 JSON */
  localPayloadJson: string;
  /** 服务端（另一台手机）版本 JSON */
  serverPayloadJson: string;
  status: ConflictStatus;
  createdAt: ISOTime;
  resolvedAt: ISOTime | null;
  /** 解决方式 */
  resolution: 'local' | 'server' | 'manual' | null;
}
