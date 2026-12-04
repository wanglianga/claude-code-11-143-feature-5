import { describe, expect, it } from 'vitest';
import { Fraction } from './fraction';
import {
  presetClosureConsistent,
  presetClosureImpossible,
  presetClosureStaticOnly,
  presetDemoChain,
  presetLongChain,
  makeDrive,
  makeRelation,
  makeWheel,
} from './presets';
import { solveProject } from './solver';
import { advanceFrame, makeFrame, recomputeFrameTable } from './simulation';
import type { Project } from './types';

const F = (s: string) => Fraction.parse(s);

describe('Fraction 精确有理数', () => {
  it('四则运算与约分、相等判断', () => {
    expect(F('1/2').add(F('1/3')).toString()).toBe('5/6');
    expect(F('2/4').eq(F('1/2'))).toBe(true);
    expect(F('-1/2').mul(F('-4')).toString()).toBe('2');
    expect(F('1').div(F('3')).toString()).toBe('1/3');
  });
  it('modOne 仅在显示层使用且恒落在 [0,1)', () => {
    expect(F('7/4').modOne().toString()).toBe('3/4');
    expect(F('-1/4').modOne().toString()).toBe('3/4');
    expect(F('-5/4').modOne().toString()).toBe('3/4');
    expect(F('2').modOne().isZero()).toBe(true);
  });
});

describe('演示链：20齿A外接40齿B、B内接10齿C，A=1圈/秒', () => {
  const r = solveProject(presetDemoChain());
  it('求解通过，无冲突无自由量', () => {
    expect(r.ok).toBe(true);
    expect(r.conflicts).toHaveLength(0);
    expect(r.freeVariables).toHaveLength(0);
  });
  it('B=-1/2、C=-2 圈/秒，初相均为 0', () => {
    expect(r.motions['wB']!.velocity.eq(F('-1/2'))).toBe(true);
    expect(r.motions['wC']!.velocity.eq(F('-2'))).toBe(true);
    expect(r.motions['wA']!.velocity.eq(F('1'))).toBe(true);
    for (const m of Object.values(r.motions)) expect(m.initialPhase.isZero()).toBe(true);
  });
  it('来源路径保留了关系身份', () => {
    const cOrigin = r.motions['wC']!.origin;
    expect(cOrigin.type).toBe('propagated');
    if (cOrigin.type === 'propagated') {
      expect(cOrigin.path.map((e) => e.relationId)).toEqual(['rAB', 'rBC']);
    }
  });
  it('有理时间帧：t=1/2 时 B=-1/4 圈，屏幕角 3/4', () => {
    const f0 = makeFrame(0, Fraction.ZERO, r.motions);
    const f1 = advanceFrame(f0, F('1/2'), r.motions);
    expect(f1.time.eq(F('1/2'))).toBe(true);
    expect(f1.angles['wB']!.eq(F('-1/4'))).toBe(true);
    expect(f1.wrappedAngles['wB']).toBe('3/4');
    expect(f1.angles['wC']!.eq(F('-1'))).toBe(true);
  });
});

describe('闭环回 A 的三种输入', () => {
  it('相容：回边传动比乘积=1，驱动在整个区间成立', () => {
    const r = solveProject(presetClosureConsistent());
    expect(r.ok).toBe(true);
    // 三条边中恰有一条成为回边（具体哪条由 BFS 遍历顺序决定，结论等价）
    expect(r.backRelationIds).toHaveLength(1);
    expect(r.forestRelationIds).toHaveLength(2);
    expect(r.motions['wA']!.velocity.eq(F('1'))).toBe(true);
    expect(r.motions['wB']!.velocity.eq(F('-1/2'))).toBe(true);
    expect(r.motions['wC']!.velocity.eq(F('-2'))).toBe(true);
  });

  it('仅能静止：无驱动时唯一解静止，加非零驱动必须拒绝', () => {
    const staticP = presetClosureStaticOnly();
    const r0 = solveProject(staticP);
    // 闭环固定根：可解但全部角速为 0，且标记为闭环锁死
    expect(r0.ok).toBe(true);
    expect(r0.lockedComponentRoots).toEqual(['wA']);
    for (const m of Object.values(r0.motions)) expect(m.velocity.isZero()).toBe(true);
    const driven: Project = {
      ...staticP,
      drives: [makeDrive('wA', '0', '1')],
    };
    const r1 = solveProject(driven);
    expect(r1.ok).toBe(false);
    expect(r1.conflicts.some((c) => /锁死为静止/.test(c.message))).toBe(true);
  });

  it('完全无解：非零相位常数导致恒假，静止也不满足', () => {
    const r = solveProject(presetClosureImpossible());
    expect(r.ok).toBe(false);
    expect(r.conflicts.some((c) => /常数矛盾/.test(c.message))).toBe(true);
  });
});

describe('自由量与孤轮', () => {
  it('孤轮必须明确列出缺初相与角速，不能启动', () => {
    const g = makeWheel('G', 12, 0, 0);
    const r = solveProject({ version: 1, wheels: [g], relations: [], drives: [] });
    expect(r.ok).toBe(false);
    expect(r.freeVariables).toHaveLength(1);
    expect(r.freeVariables[0]!.missing).toEqual(['initialPhase', 'velocity']);
  });
  it('长链孤轮 G 被单独列为自由量，主链不受影响', () => {
    const r = solveProject(presetLongChain());
    expect(r.ok).toBe(false);
    const gFree = r.freeVariables.find((f) => f.componentRoot === 'wG');
    expect(gFree).toBeDefined();
    // 主链在同轴冗余回边 zB=zF 下相容
    expect(r.motions['wA']!.velocity.eq(F('1/2'))).toBe(true);
  });
  it('孤轮补驱动后整图可解', () => {
    const p = presetLongChain();
    p.drives.push(makeDrive('wG', '1/4', '3'));
    const r = solveProject(p);
    expect(r.ok).toBe(true);
    expect(r.motions['wG']!.initialPhase.eq(F('1/4'))).toBe(true);
    expect(r.motions['wG']!.velocity.eq(F('3'))).toBe(true);
  });
});

describe('局部改齿改变闭环可动性', () => {
  it('长链把 F 从 30 齿改成 40 齿后，同轴回边锁死，驱动冲突被拒', () => {
    const p = presetLongChain();
    const f = p.wheels.find((w) => w.id === 'wF')!;
    f.teeth = 40;
    const r = solveProject(p);
    expect(r.ok).toBe(false);
    expect(r.conflicts.some((c) => /锁死为静止/.test(c.message))).toBe(true);
  });
  it('删掉桥（冗余回边）后恢复可运动', () => {
    const p = presetLongChain();
    p.wheels.find((w) => w.id === 'wF')!.teeth = 40;
    p.relations = p.relations.filter((x) => x.id !== 'rFB');
    const r = solveProject(p);
    expect(r.ok).toBe(false); // 仅剩孤轮 G 的自由量
    expect(r.conflicts).toHaveLength(0);
    expect(r.motions['wF']!.velocity.eq(F('-1/4'))).toBe(true); // -(20/40)*(1/2)
  });
});

describe('重复关系与多驱动', () => {
  it('重复（冗余）关系全部保留并各自核定，相容时不报错', () => {
    const p = presetDemoChain();
    p.relations.push(makeRelation('external', 'wA', 'wB', '0'));
    const r = solveProject(p);
    expect(p.relations.length).toBe(3);
    expect(r.backRelationIds.length).toBe(1);
    expect(r.ok).toBe(true);
  });
  it('驱动同速不同相：速度相容但相位矛盾，精确拒绝', () => {
    const p = presetDemoChain();
    p.drives.push(makeDrive('wB', '1/8', '-1/2')); // 角速对，初相错（应为 0）
    const r = solveProject(p);
    expect(r.ok).toBe(false);
    expect(r.conflicts.some((c) => /同速不同相/.test(c.message))).toBe(true);
  });
  it('驱动角速不同：报角速冲突', () => {
    const p = presetDemoChain();
    p.drives.push(makeDrive('wB', '0', '-1')); // 应为 -1/2
    const r = solveProject(p);
    expect(r.ok).toBe(false);
    expect(r.conflicts.some((c) => /角速冲突/.test(c.message))).toBe(true);
  });
  it('相位矛盾而速度相容：闭环静止分量上驱动速度0但初相错', () => {
    const p = presetClosureStaticOnly();
    p.drives = [makeDrive('wA', '1/3', '0')];
    const r = solveProject(p);
    expect(r.ok).toBe(false);
    expect(r.conflicts.some((c) => /相位矛盾而速度相容/.test(c.message))).toBe(true);
  });
});

describe('独立分量共享同一模拟时间', () => {
  it('两个无关联分量分别给驱动，各自成立且共用有理时间', () => {
    const a = makeWheel('A', 20, 0, 0);
    const b = makeWheel('B', 40, 0, 0);
    const x = makeWheel('X', 10, 0, 0);
    const project: Project = {
      version: 1,
      wheels: [a, b, x],
      relations: [makeRelation('external', a.id, b.id, '0')],
      drives: [
        makeDrive(a.id, '0', '1'),
        makeDrive(x.id, '1/2', '3'),
      ],
    };
    const r = solveProject(project);
    expect(r.ok).toBe(true);
    expect(r.components).toHaveLength(2);
    expect(r.motions[b.id]!.velocity.eq(F('-1/2'))).toBe(true);
    expect(r.motions[x.id]!.velocity.eq(F('3'))).toBe(true);
    // 同一 t=1/3 下两分量各自按自己的运动式精确取值
    const frame = makeFrame(1, F('1/3'), r.motions);
    expect(frame.angles[b.id]!.eq(F('-1/6'))).toBe(true);
    expect(frame.angles[x.id]!.eq(F('3/2'))).toBe(true); // 1/2 + 3*(1/3)
  });
});

describe('帧表重读复算', () => {
  it('工程 JSON + 帧表可复算通过', () => {
    const project = presetDemoChain();
    const solution = solveProject(project);
    let frame = makeFrame(0, Fraction.ZERO, solution.motions);
    const frames = [frame];
    for (let i = 0; i < 4; i++) {
      frame = advanceFrame(frame, F('1/4'), solution.motions);
      frames.push(frame);
    }
    const table = {
      snapshot: {
        project,
        solution,
        step: '1/4',
        startedAt: 'test',
      },
      frames,
    };
    const verdict = recomputeFrameTable(table, solveProject);
    expect(verdict.ok).toBe(true);
  });
  it('篡改帧角后复算报错', () => {
    const project = presetDemoChain();
    const solution = solveProject(project);
    const frame = makeFrame(1, F('1'), solution.motions);
    frame.angles['wB'] = F('999');
    const verdict = recomputeFrameTable(
      { snapshot: { project, solution, step: '1', startedAt: 't' }, frames: [frame] },
      solveProject,
    );
    expect(verdict.ok).toBe(false);
    expect(verdict.errors.join()).toContain('角度复算不符');
  });
});
