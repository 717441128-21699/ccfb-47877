/**
 * 类型化数据访问：把通用仓储按领域实体包装，UI 只调这里的函数。
 * 每个 saveXxx 支持新建（无 id）和更新（带 id 且库中已存在）两种场景。
 */
import {
  getEntity,
  listEntities,
  softDeleteEntity,
  upsertEntity,
  withNewSyncFields,
  newEntityId,
} from '../db/repository';
import { getDeviceId } from '../db/database';
import type {
  CurrentMeter,
  Measurement,
  MeasurePoint,
  RatingCurve,
  Section,
  SectionVertical,
  Station,
  SyncFields,
  Vertical,
} from '../domain/types';

type InputOf<T extends SyncFields> = Partial<Omit<T, keyof SyncFields>> & { id?: string };

/** 新建：补 id 与同步公共字段；更新：走 upsertEntity 的 revision 递增逻辑 */
async function createEntity<T extends SyncFields & { id: string }>(
  type: Parameters<typeof upsertEntity>[0],
  input: InputOf<T>,
  business: Omit<T, keyof SyncFields | 'id'>,
): Promise<T> {
  if (input.id) {
    const existing = (await getEntity<T>(type, input.id)) ?? null;
    if (existing) {
      return upsertEntity(type, { ...existing, ...business, id: input.id } as T);
    }
  }
  const deviceId = await getDeviceId();
  const entity = withNewSyncFields<T>(
    { ...business, id: input.id ?? newEntityId(type) } as unknown as Omit<T, keyof SyncFields>,
    deviceId,
  );
  return upsertEntity(type, entity);
}

// ---------------------------------------------------------------- 测站

export interface StationInput extends InputOf<Station> {
  name: string;
  code: string;
  riverName: string;
  location?: string;
}

export async function listStations(): Promise<Station[]> {
  const rows = await listEntities<Station>('station');
  return rows.sort((a, b) => a.code.localeCompare(b.code));
}
export const getStation = (id: string) => getEntity<Station>('station', id);

export function saveStation(input: StationInput) {
  return createEntity<Station>('station', input, {
    name: input.name,
    code: input.code,
    riverName: input.riverName,
    location: input.location ?? '',
  });
}
export const deleteStation = (id: string) => softDeleteEntity('station', id);

// ---------------------------------------------------------------- 断面

export interface SectionInput extends InputOf<Section> {
  stationId: string;
  name: string;
  leftBankCoeff?: number;
  rightBankCoeff?: number;
}

export async function listSections(stationId: string): Promise<Section[]> {
  return listEntities<Section>('section', 'station_id = ?', [stationId]);
}
export const getSection = (id: string) => getEntity<Section>('section', id);

export function saveSection(input: SectionInput) {
  return createEntity<Section>('section', input, {
    stationId: input.stationId,
    name: input.name,
    leftBankCoeff: input.leftBankCoeff ?? 0.7,
    rightBankCoeff: input.rightBankCoeff ?? 0.7,
  });
}
export const deleteSection = (id: string) => softDeleteEntity('section', id);

// ---------------------------------------------------------------- 断面固定垂线

export interface SectionVerticalInput extends InputOf<SectionVertical> {
  sectionId: string;
  distance: number;
  sortOrder: number;
}

export async function listSectionVerticals(sectionId: string): Promise<SectionVertical[]> {
  const rows = await listEntities<SectionVertical>('sectionVertical', 'section_id = ?', [sectionId]);
  return rows.sort((a, b) => a.sortOrder - b.sortOrder);
}

export function saveSectionVertical(input: SectionVerticalInput) {
  return createEntity<SectionVertical>('sectionVertical', input, {
    sectionId: input.sectionId,
    distance: input.distance,
    sortOrder: input.sortOrder,
  });
}
export const deleteSectionVertical = (id: string) => softDeleteEntity('sectionVertical', id);

// ---------------------------------------------------------------- 流速仪

export interface MeterInput extends InputOf<CurrentMeter> {
  serialNo: string;
  formulaK: number;
  formulaC: number;
  stationId?: string | null;
  minRps?: number | null;
  maxRps?: number | null;
  calibrationDate?: number | null;
  note?: string;
}

export async function listMeters(stationId?: string): Promise<CurrentMeter[]> {
  const rows = stationId
    ? await listEntities<CurrentMeter>(
        'currentMeter',
        'station_id = ? OR station_id IS NULL',
        [stationId],
      )
    : await listEntities<CurrentMeter>('currentMeter');
  return rows.sort((a, b) => a.serialNo.localeCompare(b.serialNo));
}
export const getMeter = (id: string) => getEntity<CurrentMeter>('currentMeter', id);

export function saveMeter(input: MeterInput) {
  return createEntity<CurrentMeter>('currentMeter', input, {
    stationId: input.stationId ?? null,
    serialNo: input.serialNo,
    formulaK: input.formulaK,
    formulaC: input.formulaC,
    minRps: input.minRps ?? null,
    maxRps: input.maxRps ?? null,
    calibrationDate: input.calibrationDate ?? null,
    note: input.note ?? '',
  });
}
export const deleteMeter = (id: string) => softDeleteEntity('currentMeter', id);

// ---------------------------------------------------------------- 关系线

export interface RatingCurveInput extends InputOf<RatingCurve> {
  stationId: string;
  name: string;
  pointsJson: string;
  validFrom?: number | null;
}

export async function listRatingCurves(stationId: string): Promise<RatingCurve[]> {
  return listEntities<RatingCurve>('ratingCurve', 'station_id = ?', [stationId]);
}

export function saveRatingCurve(input: RatingCurveInput) {
  return createEntity<RatingCurve>('ratingCurve', input, {
    stationId: input.stationId,
    name: input.name,
    pointsJson: input.pointsJson,
    validFrom: input.validFrom ?? null,
  });
}

// ---------------------------------------------------------------- 测次 / 垂线 / 测点

export const getMeasurement = (id: string) => getEntity<Measurement>('measurement', id);

export async function listMeasurements(stationId?: string): Promise<Measurement[]> {
  const rows = stationId
    ? await listEntities<Measurement>('measurement', 'station_id = ?', [stationId])
    : await listEntities<Measurement>('measurement');
  return rows.sort((a, b) => b.measuredAt - a.measuredAt);
}

export async function listVerticals(measurementId: string): Promise<Vertical[]> {
  const rows = await listEntities<Vertical>('vertical', 'measurement_id = ?', [measurementId]);
  return rows.sort((a, b) => a.sortOrder - b.sortOrder);
}

export const getVertical = (id: string) => getEntity<Vertical>('vertical', id);

export async function listPoints(verticalId: string): Promise<MeasurePoint[]> {
  const rows = await listEntities<MeasurePoint>('measurePoint', 'vertical_id = ?', [verticalId]);
  return rows.sort((a, b) => a.sortOrder - b.sortOrder);
}

export { upsertEntity, softDeleteEntity, newEntityId };
