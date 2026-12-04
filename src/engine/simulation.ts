/**
 * 模拟运行：求解通过后，对启动快照做离散、有理时间的帧计算。
 * 时间本身也是 Fraction（秒），单步步长为有理数，帧角 = p + v·t 全部精确计算；
 * 显示层再各自对 1 取余。运行期间不重新求解，编辑产生的是待采用稿。
 */
import { Fraction } from './fraction';
import type { Project, SolverResult, WheelMotion } from './types';

export interface Frame {
  /** 帧序号（0 为初始帧）。 */
  index: number;
  /** 有理时间（秒）。 */
  time: Fraction;
  /** 每轮的不回绕角度（圈）。 */
  angles: Record<string, Fraction>;
  /** 每轮屏幕显示角：对 1 取余后的分数串，供重读复算对照。 */
  wrappedAngles: Record<string, string>;
}

export interface SimulationSnapshot {
  /** 启动时刻采用的工程快照（与编辑态脱钩）。 */
  project: Project;
  /** 启动时刻的求解结论。 */
  solution: SolverResult;
  /** 有理单步步长（秒）。 */
  step: string;
  startedAt: string;
}

export interface FrameTable {
  snapshot: SimulationSnapshot;
  frames: Frame[];
}

/** 计算 t 时刻每轮角度（精确分数）。 */
export function anglesAt(
  motions: Record<string, WheelMotion>,
  t: Fraction,
): Record<string, Fraction> {
  const out: Record<string, Fraction> = {};
  for (const [id, m] of Object.entries(motions)) {
    out[id] = m.initialPhase.add(m.velocity.mul(t));
  }
  return out;
}

export function makeFrame(
  index: number,
  time: Fraction,
  motions: Record<string, WheelMotion>,
): Frame {
  const angles = anglesAt(motions, time);
  const wrappedAngles: Record<string, string> = {};
  for (const [id, a] of Object.entries(angles)) wrappedAngles[id] = a.modOne().toString();
  return { index, time, angles, wrappedAngles };
}

/** 从当前帧推进一个有理步长。 */
export function advanceFrame(frame: Frame, step: Fraction, motions: Record<string, WheelMotion>): Frame {
  const time = frame.time.add(step);
  return makeFrame(frame.index + 1, time, motions);
}

/**
 * 复算：用工程 JSON + 帧表重新求解并逐帧核对，
 * 保证“源约束和屏幕轮角对应”，任何不一致都精确报错。
 */
export function recomputeFrameTable(
  table: FrameTable,
  solve: (p: Project) => SolverResult,
): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  const solution = solve(table.snapshot.project);
  if (!solution.ok) {
    errors.push('复算求解失败：' + solution.conflicts.map((c) => c.message).join('；'));
    return { ok: false, errors };
  }
  const step = Fraction.parse(table.snapshot.step);
  for (const frame of table.frames) {
    const expectedTime = step.mul(Fraction.of(frame.index));
    if (!expectedTime.eq(frame.time)) {
      errors.push(`帧 ${frame.index} 时间不符：期望 ${expectedTime.toString()}，实际 ${frame.time.toString()}`);
    }
    const angles = anglesAt(solution.motions, frame.time);
    for (const [id, a] of Object.entries(angles)) {
      const stored = frame.angles[id];
      if (!stored || !stored.eq(a)) {
        errors.push(`帧 ${frame.index} 轮 ${id} 角度复算不符：期望 ${a.toString()}，存储 ${stored ?? '缺失'}`);
      }
      if (frame.wrappedAngles[id] !== a.modOne().toString()) {
        errors.push(`帧 ${frame.index} 轮 ${id} 屏幕角（对 1 取余）不符`);
      }
    }
  }
  return { ok: errors.length === 0, errors };
}
