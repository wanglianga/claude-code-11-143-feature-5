/**
 * 工程 JSON 与帧表的序列化、重读校验。
 * Fraction/bigint 不进 JSON：全部落成分数字符串，重读时再精确解析并重新求解复算。
 */
import { Fraction } from './fraction';
import { solveProject } from './solver';
import type { Frame, FrameTable } from './simulation';
import type { Project, RelationKind, SolverResult, WheelMotion } from './types';

export function cloneProject(p: Project): Project {
  return JSON.parse(JSON.stringify(p)) as Project;
}

/** 工程结构形态校验；有理数内容交给求解器逐条验。 */
export function validateProjectShape(input: unknown): { ok: true; project: Project } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (typeof input !== 'object' || input === null) return { ok: false, errors: ['根节点不是对象'] };
  const p = input as Record<string, unknown>;
  if (!Array.isArray(p.wheels) || !Array.isArray(p.relations) || !Array.isArray(p.drives)) {
    return { ok: false, errors: ['缺少 wheels / relations / drives 数组'] };
  }
  const wheelIds = new Set<string>();
  for (const w of p.wheels as unknown[]) {
    const o = w as Record<string, unknown>;
    if (typeof o.id !== 'string' || typeof o.label !== 'string') errors.push('存在缺少 id/label 的轮');
    else if (wheelIds.has(o.id)) errors.push(`轮编号重复: ${o.id}`);
    else wheelIds.add(o.id);
    if (typeof o.teeth !== 'number' || !Number.isInteger(o.teeth) || o.teeth <= 0) {
      errors.push(`轮 ${String(o.id)} 齿数必须是正整数`);
    }
    if (typeof o.x !== 'number' || typeof o.y !== 'number') errors.push(`轮 ${String(o.id)} 缺少画板坐标`);
  }
  const relIds = new Set<string>();
  for (const r of p.relations as unknown[]) {
    const o = r as Record<string, unknown>;
    if (typeof o.id !== 'string') errors.push('存在缺少 id 的关系');
    else if (relIds.has(o.id)) errors.push(`关系编号重复: ${o.id}`);
    else relIds.add(o.id);
    if (!['external', 'internal', 'coaxial'].includes(o.kind as RelationKind)) {
      errors.push(`关系 ${String(o.id)} 类型非法`);
    }
    if (typeof o.aId !== 'string' || typeof o.bId !== 'string') errors.push(`关系 ${String(o.id)} 缺少端点`);
    if (typeof o.phase !== 'string') errors.push(`关系 ${String(o.id)} 相位必须是有理数字符串`);
  }
  const drvIds = new Set<string>();
  for (const d of p.drives as unknown[]) {
    const o = d as Record<string, unknown>;
    if (typeof o.id !== 'string') errors.push('存在缺少 id 的驱动');
    else if (drvIds.has(o.id)) errors.push(`驱动编号重复: ${o.id}`);
    else drvIds.add(o.id);
    if (typeof o.wheelId !== 'string') errors.push(`驱动 ${String(o.id)} 缺少轮编号`);
    if (typeof o.initialPhase !== 'string' || typeof o.velocity !== 'string') {
      errors.push(`驱动 ${String(o.id)} 初相/角速必须是有理数字符串`);
    }
  }
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, project: input as Project };
}

export function projectToJson(p: Project): string {
  return JSON.stringify(p, null, 2);
}

export interface FrameTableDto {
  format: 'gear-frame-table/v1';
  snapshot: { project: Project; step: string; startedAt: string };
  frames: Array<{
    index: number;
    time: string;
    angles: Record<string, string>;
    wrappedAngles: Record<string, string>;
  }>;
}

/** 帧表转可落盘 DTO（Fraction -> 字符串）。 */
export function frameTableToDto(table: FrameTable): FrameTableDto {
  return {
    format: 'gear-frame-table/v1',
    snapshot: {
      project: table.snapshot.project,
      step: table.snapshot.step,
      startedAt: table.snapshot.startedAt,
    },
    frames: table.frames.map((f) => ({
      index: f.index,
      time: f.time.toString(),
      angles: Object.fromEntries(Object.entries(f.angles).map(([k, v]) => [k, v.toString()])),
      wrappedAngles: f.wrappedAngles,
    })),
  };
}

/**
 * 重读帧表：形态校验 + 重新求解 + 逐帧有理复算。
 * 通过后才把 Fraction 还原回内存帧表，保证源约束与屏幕轮角对应。
 */
export function reviveFrameTable(
  dto: unknown,
): { ok: true; table: FrameTable } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (typeof dto !== 'object' || dto === null) return { ok: false, errors: ['帧表不是对象'] };
  const d = dto as Partial<FrameTableDto>;
  if (d.format !== 'gear-frame-table/v1') errors.push('帧表格式标识不符');
  const shape = validateProjectShape(d.snapshot?.project);
  if (!shape.ok) errors.push(...shape.errors);
  if (typeof d.snapshot?.step !== 'string') errors.push('缺少有理步长');
  if (!Array.isArray(d.frames)) errors.push('缺少 frames 数组');
  if (errors.length > 0) return { ok: false, errors };

  const project = shape.ok ? shape.project : (d.snapshot!.project as Project);
  const solution: SolverResult = solveProject(project);
  if (!solution.ok) {
    return { ok: false, errors: ['帧表工程当前求解不通过：', ...solution.conflicts.map((c) => c.message), ...solution.freeVariables.map((f) => f.message)] };
  }
  const frames: Frame[] = [];
  for (const raw of d.frames!) {
    const time = Fraction.parse(raw.time);
    const angles: Record<string, Fraction> = {};
    for (const [id, s] of Object.entries(raw.angles)) angles[id] = Fraction.parse(s);
    frames.push({ index: raw.index, time, angles, wrappedAngles: raw.wrappedAngles });
  }
  const table: FrameTable = {
    snapshot: { project, solution, step: d.snapshot!.step, startedAt: d.snapshot!.startedAt },
    frames,
  };
  // 逐帧复算（含屏幕取余对照）
  for (const f of frames) {
    for (const [id, m] of Object.entries(solution.motions) as [string, WheelMotion][]) {
      const expect = m.initialPhase.add(m.velocity.mul(f.time));
      const got = f.angles[id];
      if (!got || !got.eq(expect)) errors.push(`帧 ${f.index} 轮 ${id} 角度复算不符：期望 ${expect.toString()}，存储 ${got ?? '缺失'}`);
      if (f.wrappedAngles[id] !== expect.modOne().toString()) errors.push(`帧 ${f.index} 轮 ${id} 屏幕角（对 1 取余）不符`);
    }
  }
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, table };
}
