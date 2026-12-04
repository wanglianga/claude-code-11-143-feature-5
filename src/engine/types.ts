/**
 * 领域模型：传动工程的结构定义。
 * 角度 θ 一律以“不回绕的圈数”表示；只有屏幕显示时才对 1 取余。
 */
import type { Fraction } from './fraction';

/** 关系类型：外啮合（反向）、内啮合（同向）、刚性同轴（1:1）。 */
export type RelationKind = 'external' | 'internal' | 'coaxial';

export interface Wheel {
  /** 稳定编号：删除其他轮、撤销等操作都不会复用或改写它。 */
  id: string;
  /** 正整数齿数。 */
  teeth: number;
  /** 画板坐标（仅用于 SVG 示意，不参与任何运动学判断）。 */
  x: number;
  y: number;
  label: string;
}

/**
 * 关系 A -> B：
 *   外啮合  θB = -(zA/zB) θA + b
 *   内啮合  θB =  (zA/zB) θA + b
 *   同轴    θB = θA + b
 * b 为有理相位常数（圈）。
 */
export interface Relation {
  id: string;
  kind: RelationKind;
  aId: string;
  bId: string;
  /** 序列化为 "p/q" 字符串；求解器层再转 Fraction。 */
  phase: string;
}

/**
 * 驱动：θ_wheel = p + v t（p、v 均为有理数，v 单位：圈/秒）。
 * 同一连通分量指定多个驱动时，必须在整个区间逐点相容（初相与角速都相等）。
 */
export interface Drive {
  id: string;
  wheelId: string;
  /** 初相 p（圈），字符串形式的有理数。 */
  initialPhase: string;
  /** 角速 v（圈/秒），字符串形式的有理数。 */
  velocity: string;
}

export interface Project {
  version: 1;
  wheels: Wheel[];
  relations: Relation[];
  drives: Drive[];
}

/** 求解器对单个轮给出的运动结论（全部为精确有理数）。 */
export interface WheelMotion {
  wheelId: string;
  /** 初相 p_i。 */
  initialPhase: Fraction;
  /** 角速 v_i。 */
  velocity: Fraction;
  /** 来源说明：驱动直给 / 由哪些关系沿哪条路径传播 / 仍自由。 */
  origin: MotionOrigin;
}

export type MotionOrigin =
  | { type: 'drive'; driveId: string }
  | { type: 'propagated'; path: SourceEdge[] }
  | { type: 'free' };

/** 来源路径上的一条边（关系 + 传播方向）。 */
export interface SourceEdge {
  relationId: string;
  fromId: string;
  toId: string;
  kind: RelationKind;
}

export interface SolverConflict {
  /** 触发冲突的关系或驱动 id。 */
  subjectId: string;
  subjectType: 'relation' | 'drive';
  message: string;
  /** 闭环时给出构成环的关系路径（如有）。 */
  cycle?: SourceEdge[];
}

export interface FreeVariable {
  /** 自由量所在连通分量的代表轮 id。 */
  componentRoot: string;
  wheelIds: string[];
  /** 需要用户补的初值（任一轮的初相）与角速。 */
  missing: Array<'initialPhase' | 'velocity'>;
  message: string;
}

export interface SolverResult {
  ok: boolean;
  motions: Record<string, WheelMotion>;
  conflicts: SolverConflict[];
  freeVariables: FreeVariable[];
  /** 连通分量划分（按无向关系边）。 */
  components: string[][];
  /** 生成森林：每个分量保留的树边关系 id。 */
  forestRelationIds: string[];
  /** 非树边（回边）关系 id：闭环核定的对象。 */
  backRelationIds: string[];
  /** 被回边 α≠0 固定为静止的分量根轮 id（闭环锁死，唯一运动是不动）。 */
  lockedComponentRoots: string[];
}
