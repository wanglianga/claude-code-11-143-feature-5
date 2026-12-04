/**
 * 准静态齿隙引擎测试。
 * 重点：题目给定算例的精确有理结果、二级链由实际输出驱动、
 * 非法结构/初态/历史拒绝、长链往返的单调与停歇、重演审计能抓“每帧 |q| 合格但过程错误”。
 */
import { describe, expect, it } from 'vitest';
import { Fraction } from './fraction';
import {
  auditTrace,
  backlashFingerprint,
  backlashTraceToDto,
  compileBacklashTree,
  firstChangedCommandIndex,
  reviveBacklashTrace,
  runBacklash,
  sampleTimeline,
  validateBacklashShape,
  validateCommands,
  validateInitialState,
  type BacklashCommand,
  type BacklashCommandHistory,
  type BacklashEdge,
  type BacklashInitialState,
  type BacklashNode,
  type BacklashTree,
} from './backlash';

const F = (s: string) => Fraction.parse(s);

function node(id: string, label: string = id, x = 0, y = 0): BacklashNode {
  return { id, label, x, y };
}
function edge(id: string, parentId: string, childId: string, a = '-1', b = '0', g = '1/10'): BacklashEdge {
  return { id, parentId, childId, a, b, g };
}
function cmd(id: string, t: string, angle: string): BacklashCommand {
  return { id, t, angle };
}

/** 题目算例树：等齿外啮合 a=-1、b=0、g=0.1，根 R、子 W（可再挂第二级）。 */
function specTree(levels = 1): BacklashTree {
  const nodes: BacklashNode[] = [node('wR', '根轮', 120, 200), node('wW', '一轮', 320, 200)];
  const edges: BacklashEdge[] = [edge('e1', 'wR', 'wW')];
  if (levels >= 2) {
    nodes.push(node('wX', '末轮', 520, 200));
    edges.push(edge('e2', 'wW', 'wX'));
  }
  return { version: 1, rootId: 'wR', nodes, edges };
}

/** 题目算例历史：根依次走 0.3、0.15、-0.1（时间严格递增，节点间线性）。 */
function specHistory(): BacklashCommandHistory {
  return {
    commands: [
      cmd('c0', '0', '0'),
      cmd('c1', '1', '3/10'),
      cmd('c2', '2', '3/20'),
      cmd('c3', '3', '-1/10'),
    ],
  };
}

function zeroInitial(ids: string[]): BacklashInitialState {
  return { angles: Object.fromEntries(ids.map((id) => [id, '0'])) };
}

function angleAt(trace: ReturnType<typeof runBacklash>, t: string, nodeId: string): Fraction {
  const ev = trace.events.find((e) => e.t.eq(F(t)));
  if (!ev) throw new Error(`缺少事件 t=${t}`);
  return ev.angles[nodeId]!;
}

describe('齿隙树结构校验：只认单根有向传动树', () => {
  it('合法树编译通过，传播顺序保证父先于子', () => {
    const r = compileBacklashTree(specTree(2));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.compiled.order).toEqual(['wR', 'wW', 'wX']);
      expect(r.compiled.childEdge.get('wW')!.id).toBe('e1');
      expect(r.compiled.childEdge.get('wX')!.id).toBe('e2');
    }
  });

  it('闭环被拒绝（不猜动力学分配）', () => {
    const tree: BacklashTree = {
      version: 1,
      rootId: 'A',
      nodes: [node('A'), node('B'), node('C')],
      edges: [edge('e1', 'A', 'B'), edge('e2', 'B', 'C'), edge('e3', 'C', 'A')],
    };
    const r = compileBacklashTree(tree);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues.some((i) => /闭环|不可达/.test(i.message))).toBe(true);
  });

  it('一个成员两条父连接（合流/多驱动）被拒绝', () => {
    const tree: BacklashTree = {
      version: 1,
      rootId: 'A',
      nodes: [node('A'), node('B'), node('C')],
      edges: [edge('e1', 'A', 'C'), edge('e2', 'B', 'C')],
    };
    const r = compileBacklashTree(tree);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues.some((i) => /恰有一条父连接|不可达/.test(i.message))).toBe(true);
  });

  it('孤岛成员（第二根驱动轴）被拒绝', () => {
    const tree: BacklashTree = {
      version: 1,
      rootId: 'A',
      nodes: [node('A'), node('B'), node('D')],
      edges: [edge('e1', 'A', 'B')],
    };
    const r = compileBacklashTree(tree);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues.some((i) => /不可达/.test(i.message))).toBe(true);
  });

  it('a=0、负 g、根不存在、根挂父连接均被拒绝', () => {
    const badA = compileBacklashTree({
      version: 1, rootId: 'A', nodes: [node('A'), node('B')],
      edges: [edge('e1', 'A', 'B', '0')],
    });
    expect(badA.ok).toBe(false);
    const badG = compileBacklashTree({
      version: 1, rootId: 'A', nodes: [node('A'), node('B')],
      edges: [edge('e1', 'A', 'B', '-1', '0', '-1/10')],
    });
    expect(badG.ok).toBe(false);
    const badRoot = compileBacklashTree({
      version: 1, rootId: 'Z', nodes: [node('A'), node('B')],
      edges: [edge('e1', 'A', 'B')],
    });
    expect(badRoot.ok).toBe(false);
    const rootHasParent = compileBacklashTree({
      version: 1, rootId: 'A', nodes: [node('A'), node('B')],
      edges: [edge('e1', 'B', 'A')],
    });
    expect(rootHasParent.ok).toBe(false);
  });
});

describe('指令历史与初接触状态', () => {
  it('时间必须严格递增，角与时间都得是有理数', () => {
    expect(validateCommands([cmd('c0', '0', '0'), cmd('c1', '0', '1')])).not.toHaveLength(0);
    expect(validateCommands([cmd('c0', '1', '0'), cmd('c1', '1/2', '1')])).not.toHaveLength(0);
    expect(validateCommands([cmd('c0', 'x', '0')])).not.toHaveLength(0);
    expect(validateCommands([cmd('c0', '0', 'y')])).not.toHaveLength(0);
    expect(validateCommands(specHistory().commands)).toHaveLength(0);
  });

  it('初态逐边验界：q0 超出 [-g,g] 判非法，根角必须等于首指令角', () => {
    const compiled = compileBacklashTree(specTree());
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    const overBound = validateInitialState(
      compiled.compiled,
      { angles: { wR: '0', wW: '1/5' } }, // q0=1/5 > g=1/10
      specHistory().commands,
    );
    expect(overBound.ok).toBe(false);
    const rootMismatch = validateInitialState(
      compiled.compiled,
      { angles: { wR: '1/100', wW: '0' } },
      specHistory().commands,
    );
    expect(rootMismatch.ok).toBe(false);
    const ok = validateInitialState(compiled.compiled, zeroInitial(['wR', 'wW']), specHistory().commands);
    expect(ok.ok).toBe(true);
  });
});

describe('题目算例：a=-1、b=0、g=0.1，根走 0.3、0.15、-0.1', () => {
  const tree = specTree(1);
  const trace = runBacklash(tree, zeroInitial(['wR', 'wW']), specHistory());

  it('子依次为 -0.2、-0.2、0（停歇发生在反向空程中）', () => {
    expect(angleAt(trace, '0', 'wR').eq(F('0'))).toBe(true);
    expect(angleAt(trace, '1', 'wR').eq(F('3/10'))).toBe(true);
    expect(angleAt(trace, '1', 'wW').eq(F('-1/5'))).toBe(true);
    expect(angleAt(trace, '2', 'wW').eq(F('-1/5'))).toBe(true);
    expect(angleAt(trace, '3', 'wW').eq(F('0'))).toBe(true);
  });

  it('游隙 q 与接触侧：t=1 贴上界 +g，t=2 界内停歇，t=3 贴下界 -g', () => {
    const at1 = trace.events.find((e) => e.t.eq(F('1')))!.edgeStates['e1']!;
    const at2 = trace.events.find((e) => e.t.eq(F('2')))!.edgeStates['e1']!;
    const at3 = trace.events.find((e) => e.t.eq(F('3')))!.edgeStates['e1']!;
    expect(at1.q.eq(F('1/10'))).toBe(true);
    expect(at1.contact).toBe('upper');
    expect(at2.q.eq(F('-1/20'))).toBe(true);
    expect(at2.contact).toBe('free');
    expect(at3.q.eq(F('-1/10'))).toBe(true);
    expect(at3.contact).toBe('lower');
  });

  it('逐分段处理而非首尾跳算：访问日志记录 split/dormant/split 与两个拐点', () => {
    expect(trace.accessLog.map((v) => v.outcome)).toEqual(['split', 'dormant', 'split']);
    expect(trace.cost.breakpoints).toBe(2);
    expect(trace.cost.commandSegments).toBe(3);
    // 反向段的贴边切换时刻是精确有理数 t=11/5；切换瞬间子角仍为停歇值 -1/5，到 t=3 才回到 0
    const lowerBp = trace.edgeBreakpoints.find((bp) => bp.side === 'lower')!;
    expect(lowerBp.t.eq(F('11/5'))).toBe(true);
    expect(sampleTimeline(trace.timelines['wW']!, F('11/5')).eq(F('-1/5'))).toBe(true);
    expect(sampleTimeline(trace.timelines['wW']!, F('3')).eq(F('0'))).toBe(true);
  });

  it('完整记忆审计零错误', () => {
    expect(auditTrace(trace)).toHaveLength(0);
  });
});

describe('二级链：第二级必须由第一轮实际输出驱动，反向指令连穿两个间隙', () => {
  const tree = specTree(2);
  const trace = runBacklash(tree, zeroInitial(['wR', 'wW', 'wX']), specHistory());

  it('一轮输出与单级算例完全一致', () => {
    expect(angleAt(trace, '1', 'wW').eq(F('-1/5'))).toBe(true);
    expect(angleAt(trace, '2', 'wW').eq(F('-1/5'))).toBe(true);
    expect(angleAt(trace, '3', 'wW').eq(F('0'))).toBe(true);
  });

  it('末轮只在首次驱动中动一次（0→1/10），反向空程全程停歇，段末才刚触对侧', () => {
    expect(angleAt(trace, '0', 'wX').eq(F('0'))).toBe(true);
    expect(angleAt(trace, '1', 'wX').eq(F('1/10'))).toBe(true);
    expect(angleAt(trace, '2', 'wX').eq(F('1/10'))).toBe(true);
    expect(angleAt(trace, '3', 'wX').eq(F('1/10'))).toBe(true);
    // t=2 仍贴下界；t=3 时空程恰好耗尽，刚换上界接触但尚未被带动
    const at2 = trace.events.find((e) => e.t.eq(F('2')))!.edgeStates['e2']!;
    const at3 = trace.events.find((e) => e.t.eq(F('3')))!.edgeStates['e2']!;
    expect(at2.q.eq(F('-1/10'))).toBe(true);
    expect(at2.contact).toBe('lower');
    expect(at3.q.eq(F('1/10'))).toBe(true);
    expect(at3.contact).toBe('upper');
  });

  it('审计零错误，且代价记录覆盖两条连接的全部访问', () => {
    expect(auditTrace(trace)).toHaveLength(0);
    // 根时间线 3 段 → e1 访问 3 次；一轮时间线被拆成 5 段（2+1+2）→ e2 访问 5 次
    const byEdge = (id: string) => trace.accessLog.filter((v) => v.edgeId === id).length;
    expect(byEdge('e1')).toBe(3);
    expect(byEdge('e2')).toBe(5);
    expect(trace.cost.edgeVisits).toBe(8);
  });
});

describe('g=0 退化为理想仿射同步（无空程可耗）', () => {
  it('子角始终等于 aθ父+b，没有停歇段与拐点', () => {
    const tree: BacklashTree = {
      version: 1, rootId: 'wR',
      nodes: [node('wR'), node('wW')],
      edges: [edge('e1', 'wR', 'wW', '-2', '1/4', '0')],
    };
    const history: BacklashCommandHistory = {
      commands: [cmd('c0', '0', '0'), cmd('c1', '1', '1/2'), cmd('c2', '2', '-1/2')],
    };
    const trace = runBacklash(tree, { angles: { wR: '0', wW: '1/4' } }, history);
    expect(angleAt(trace, '1', 'wW').eq(F('-3/4'))).toBe(true); // -2·1/2+1/4
    expect(angleAt(trace, '2', 'wW').eq(F('5/4'))).toBe(true);  // -2·(-1/2)+1/4
    expect(trace.cost.breakpoints).toBe(0);
    for (const ev of trace.events) expect(ev.edgeStates['e1']!.q.isZero()).toBe(true);
    expect(auditTrace(trace)).toHaveLength(0);
  });
});

describe('长链多次往返：单调或停歇、拐点连续、编辑影响范围', () => {
  function longChain(): BacklashTree {
    const ids = ['A', 'B', 'C', 'D'];
    return {
      version: 1,
      rootId: 'A',
      nodes: ids.map((id) => node(id, id)),
      edges: ids.slice(1).map((id, i) => edge(`e${i}`, ids[i]!, id)),
    };
  }
  const history: BacklashCommandHistory = {
    commands: [
      cmd('c0', '0', '0'),
      cmd('c1', '1', '1/2'),
      cmd('c2', '2', '-1/2'),
      cmd('c3', '3', '1/2'),
    ],
  };

  it('长链重演通过审计，每个单调段内无成员反向', () => {
    const trace = runBacklash(longChain(), zeroInitial(['A', 'B', 'C', 'D']), history);
    expect(auditTrace(trace)).toHaveLength(0);
    // 父时间线被逐段拆分：e1 处理 3 段、e2 处理 6 段、e3 处理 9 段，共 18 次连接访问
    const count = (id: string) => trace.accessLog.filter((v) => v.edgeId === id).length;
    expect(count('e0')).toBe(3);
    expect(count('e1')).toBe(6);
    expect(count('e2')).toBe(9);
    expect(trace.cost.edgeVisits).toBe(18);
    // 末端停歇区明确存在：D 的首段时间线是斜率 0 的停歇段，间隙逐级耗散后才被带动
    const dTimeline = trace.timelines['D']!;
    expect(dTimeline.segments[0]!.slope.isZero()).toBe(true);
    expect(dTimeline.segments[0]!.t0.isZero()).toBe(true);
    // 手算：t=1 时 A=1/2、B=-2/5、C=3/10、D=-1/5（逐级空程 0.1）
    expect(angleAt(trace, '0', 'D').isZero()).toBe(true);
    expect(angleAt(trace, '1', 'D').eq(F('-1/5'))).toBe(true);
  });

  it('只改晚期指令：早期事件完全不变，差异从该指令时刻才出现，重算范围可定位', () => {
    const base = runBacklash(longChain(), zeroInitial(['A', 'B', 'C', 'D']), history);
    const edited: BacklashCommandHistory = {
      commands: history.commands.map((c) => (c.id === 'c3' ? { ...c, angle: '3/5' } : c)),
    };
    expect(firstChangedCommandIndex(history.commands, edited.commands)).toBe(3);
    const next = runBacklash(longChain(), zeroInitial(['A', 'B', 'C', 'D']), edited);
    for (const t of ['0', '1', '2']) {
      const a = base.events.find((e) => e.t.eq(F(t)))!;
      const b = next.events.find((e) => e.t.eq(F(t)))!;
      for (const id of ['A', 'B', 'C', 'D']) expect(a.angles[id]!.eq(b.angles[id]!)).toBe(true);
    }
    expect(angleAt(next, '3', 'A').eq(F('3/5'))).toBe(true);
    expect(angleAt(next, '3', 'A').eq(angleAt(base, '3', 'A'))).toBe(false);
  });

  it('改早期指令使指纹改变，旧重演快照不能冒充新结果', () => {
    const edited: BacklashCommandHistory = {
      commands: history.commands.map((c) => (c.id === 'c1' ? { ...c, angle: '11/20' } : c)),
    };
    const fp1 = backlashFingerprint(longChain(), zeroInitial(['A', 'B', 'C', 'D']), history.commands);
    const fp2 = backlashFingerprint(longChain(), zeroInitial(['A', 'B', 'C', 'D']), edited.commands);
    expect(fp1).not.toBe(fp2);
    expect(firstChangedCommandIndex(history.commands, edited.commands)).toBe(1);
  });
});

describe('导出与重读：从初接触状态完整重演，拒绝过程错误而非只看 |q|', () => {
  const trace = runBacklash(specTree(1), zeroInitial(['wR', 'wW']), specHistory());

  it('DTO 含每个事件的角、q 与原指令 JSON', () => {
    const dto = backlashTraceToDto(trace);
    expect(dto.format).toBe('backlash-trace/v1');
    expect(dto.commands).toEqual(specHistory().commands);
    expect(dto.events[0]!.angles['wW']).toBe('0');
    expect(dto.events.some((e) => e.edgeStates['e1']!.q === '1/10')).toBe(true);
    expect(validateBacklashShape(dto).ok).toBe(true);
  });

  it('原样快照可重读，且重演结果逐事件相等', () => {
    const verdict = reviveBacklashTrace(backlashTraceToDto(trace));
    expect(verdict.ok).toBe(true);
    if (verdict.ok) {
      expect(verdict.trace.events).toHaveLength(trace.events.length);
      expect(angleAt(verdict.trace, '3', 'wW').eq(F('0'))).toBe(true);
    }
  });

  it('篡改事件角但保持每帧 |q| 仍在界内，照样被重演审计抓出', () => {
    const dto = backlashTraceToDto(trace);
    // 把 t=2（停歇段、界内 free）的子角从 -1/5 改成 -3/20：
    // 新 q = -3/20 + 3/20 = 0，仍在 [-1/10,1/10] 内，但违背“界内不跟随”的真实过程
    const target = dto.events.find((e) => e.t === '2')!;
    target.angles['wW'] = '-3/20';
    target.edgeStates['e1'] = { q: '0', contact: 'free' };
    const verdict = reviveBacklashTrace(dto);
    expect(verdict.ok).toBe(false);
    if (!verdict.ok) expect(verdict.errors.join()).toContain('不符');
  });

  it('指纹不符（撤销/修改 g）直接判旧快照作废', () => {
    const dto = backlashTraceToDto(trace);
    dto.tree.edges[0]!.g = '1/20';
    const verdict = reviveBacklashTrace(dto);
    expect(verdict.ok).toBe(false);
    if (!verdict.ok) expect(verdict.errors.join()).toContain('指纹');
  });

  it('形态校验拒绝缺字段的快照', () => {
    expect(validateBacklashShape({ tree: {} }).ok).toBe(false);
    expect(validateBacklashShape(null).ok).toBe(false);
  });
});

describe('任意历史时刻回到：时间线采样不丢接触态', () => {
  it('回到中段读到的是当时贴边/停歇状态，不会清零游隙', () => {
    const trace = runBacklash(specTree(1), zeroInitial(['wR', 'wW']), specHistory());
    // t=9/5 处于反向停歇段，子角仍为 -1/5，q 在界内
    const t = F('9/5');
    expect(sampleTimeline(trace.timelines['wW']!, t).eq(F('-1/5'))).toBe(true);
    const rootNow = sampleTimeline(trace.timelines['wR']!, t); // 区间[1,2]内 9/50
    expect(rootNow.eq(F('9/50'))).toBe(true);
    const q = F('-1/5').sub(F('-1').mul(rootNow));
    expect(q.eq(F('-1/50'))).toBe(true); // -10/50 + 9/50 = -1/50，界内停歇，游隙未被清零
  });
});
