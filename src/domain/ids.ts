/**
 * ID 与设备标识。
 * 离线优先：所有 ID 在本机生成，带前缀便于辨认实体类型。
 */

let counter = 0;

function randPart(): string {
  return Math.random().toString(36).slice(2, 10);
}

/** 生成实体 ID，如 meas_a1b2c3d4_0001 */
export function makeId(prefix: string): string {
  counter += 1;
  const t = Date.now().toString(36);
  return `${prefix}_${t}${randPart()}${counter.toString(36).padStart(4, '0')}`;
}

export function timestampNow(): number {
  return Date.now();
}
