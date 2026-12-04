/**
 * 演示预设与稳定 id 工具。
 * 所有预设都是“虚构教具”数据：画板坐标只决定 SVG 示意位置，
 * 不参与齿形接触判断，也不控制任何真实机器。
 */
import type { Drive, Project, Relation, RelationKind, Wheel } from './types';

let counter = 0;
export function uid(prefix: string): string {
  counter += 1;
  return `${prefix}_${Date.now().toString(36)}_${counter}`;
}

export function makeWheel(label: string, teeth: number, x: number, y: number): Wheel {
  return { id: uid('w'), label, teeth, x, y };
}

export function makeRelation(
  kind: RelationKind,
  aId: string,
  bId: string,
  phase = '0',
): Relation {
  return { id: uid('r'), kind, aId, bId, phase };
}

export function makeDrive(wheelId: string, initialPhase: string, velocity: string): Drive {
  return { id: uid('d'), wheelId, initialPhase, velocity };
}

function wheel(label: string, id: string, teeth: number, x: number, y: number): Wheel {
  return { id, label, teeth, x, y };
}
function rel(id: string, kind: RelationKind, aId: string, bId: string, phase = '0'): Relation {
  return { id, kind, aId, bId, phase };
}
function drv(id: string, wheelId: string, initialPhase: string, velocity: string): Drive {
  return { id, wheelId, initialPhase, velocity };
}

/**
 * 预设 1：20 齿 A 外接 40 齿 B，B 内接 10 齿 C，b 全 0。
 * A 每秒 1 圈 => B = -1/2 圈/秒，C = -2 圈/秒。
 */
export function presetDemoChain(): Project {
  const A = wheel('A', 'wA', 20, 140, 200);
  const B = wheel('B', 'wB', 40, 340, 200);
  const C = wheel('C', 'wC', 10, 520, 200);
  return {
    version: 1,
    wheels: [A, B, C],
    relations: [
      rel('rAB', 'external', 'wA', 'wB', '0'),
      rel('rBC', 'internal', 'wB', 'wC', '0'),
    ],
    drives: [drv('dA', 'wA', '0', '1')],
  };
}

/**
 * 预设 2a（相容闭环）：再加 C 外接 A，b=0。
 * 三条边的传动比乘积 (-1/2)·4·(-1/2) = 1，闭环与驱动逐点相容，可正常运转。
 */
export function presetClosureConsistent(): Project {
  const p = presetDemoChain();
  p.relations.push(rel('rCA', 'external', 'wC', 'wA', '0'));
  return p;
}

/**
 * 预设 2b（仅能静止）：闭环含奇数条外啮合（三条全外啮合），
 * 传动比乘积 (-1/2)·(-4)·(-1/2) = -1 ≠ 1，回边把根角固定且角速压成 0。
 * 不带驱动时整个分量唯一解是静止；任何非零驱动都会被拒绝。
 */
export function presetClosureStaticOnly(): Project {
  const A = wheel('A', 'wA', 20, 140, 200);
  const B = wheel('B', 'wB', 40, 340, 200);
  const C = wheel('C', 'wC', 10, 520, 200);
  return {
    version: 1,
    wheels: [A, B, C],
    relations: [
      rel('rAB', 'external', 'wA', 'wB', '0'),
      rel('rBC', 'external', 'wB', 'wC', '0'),
      rel('rCA', 'external', 'wC', 'wA', '0'),
    ],
    drives: [],
  };
}

/**
 * 预设 2c（完全无解）：传动比乘积为 1（速度层面相容），
 * 但回边带非零相位 b=1/4，消元后剩余 1/4 ≠ 0 的常数矛盾，
 * 即使全体静止也无法满足——一组实际不相容的关系。
 */
export function presetClosureImpossible(): Project {
  const p = presetClosureConsistent();
  const back = p.relations.find((r) => r.id === 'rCA')!;
  back.phase = '1/4';
  return p;
}

/**
 * 预设 3：长轴链 A-B-C-D-E-F（五条外啮合）+ 冗余回边 F 同轴 B。
 * 回边与树路径 B→…→F 构成环：树路径传动比为 zB/zF（4 条外啮合，符号为正），
 * 同轴边要求 θB=θF，于是 (zB/zF - 1)θB = 0——
 *   zB = zF 时 α=0，闭环相容可运动；把 F 改成别的齿数，α≠0，分量立刻被锁死。
 * 这正是“同轴常被加上冗余连接，换一个齿数又会改变闭环是否能运动”。
 * 另含一个孤轮 G，演示自由量必须显式提供初值与角速。
 */
export function presetLongChain(): Project {
  const xs = [100, 260, 420, 580, 740, 900];
  const labels = ['A', 'B', 'C', 'D', 'E', 'F'];
  const teeth = [20, 30, 20, 30, 20, 30];
  const wheels = labels.map((l, i) => wheel(l, 'w' + l, teeth[i]!, xs[i]!, 180));
  wheels.push(wheel('G', 'wG', 16, 500, 380));
  const relations: Relation[] = [];
  for (let i = 0; i < labels.length - 1; i++) {
    relations.push(rel(`r${labels[i]}${labels[i + 1]}`, 'external', 'w' + labels[i], 'w' + labels[i + 1], '0'));
  }
  // 冗余回边：F 与 B 刚性同轴（b=0）。zB=zF=30 时相容，改 F 齿数即锁死。
  relations.push(rel('rFB', 'coaxial', 'wF', 'wB', '0'));
  return {
    version: 1,
    wheels,
    relations,
    drives: [drv('dA', 'wA', '0', '1/2')],
  };
}

export const PRESETS: Array<{ key: string; name: string; build: () => Project; hint: string }> = [
  { key: 'demo', name: '演示链 A外B内C（A=1圈/秒）', build: presetDemoChain, hint: 'B=-1/2、C=-2 圈/秒' },
  { key: 'closure-ok', name: '闭环相容（C 外接回 A）', build: presetClosureConsistent, hint: '回边传动比乘积=1，驱动逐点成立' },
  { key: 'closure-static', name: '闭环仅能静止（三外啮合）', build: presetClosureStaticOnly, hint: '乘积=-1，非零驱动会被拒绝' },
  { key: 'closure-impossible', name: '闭环完全无解（b=1/4）', build: presetClosureImpossible, hint: '常数矛盾，静止也不满足' },
  { key: 'long-chain', name: '长轴链 + 冗余回边 + 孤轮', build: presetLongChain, hint: '演练改齿、删桥与自由量' },
];
