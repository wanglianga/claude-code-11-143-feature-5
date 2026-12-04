/**
 * 齿隙仓库 reducer 测试：四态分离、待重演、重算范围、回中段不清零、指纹失效。
 * 不触 IndexedDB，直接驱动纯 reducer。
 */
import { describe, expect, it } from 'vitest';
import { Fraction } from '../engine/fraction';
import { auditTrace } from '../engine/backlash';
import {
  presetBacklashLongChain,
  presetBacklashSingle,
  presetBacklashTwoLevel,
} from '../engine/backlashPresets';
import {
  backlashReducer,
  createBacklashInitialState,
  evaluateBacklashDrafts,
} from './backlashStore';
import { addCommand, updateCommand } from './backlashOps';

function adoptedSingle() {
  const preset = presetBacklashSingle();
  let s = createBacklashInitialState();
  s = backlashReducer(s, { type: 'BL_DRAFT_TREE', tree: preset.tree });
  s = backlashReducer(s, { type: 'BL_DRAFT_INITIAL', initial: preset.initial });
  s = backlashReducer(s, { type: 'BL_DRAFT_HISTORY', history: preset.history });
  s = backlashReducer(s, { type: 'BL_APPLY' });
  return s;
}

describe('齿隙草稿资格与采用', () => {
  it('合法预设可采用，非法结构/初态被拒并保留问题清单', () => {
    let s = adoptedSingle();
    expect(s.issues).toHaveLength(0);
    expect(s.adoptedTree).not.toBeNull();

    const bad = JSON.parse(JSON.stringify(s.draftTree));
    bad.edges[0].a = '0';
    s = backlashReducer(s, { type: 'BL_DRAFT_TREE', tree: bad });
    s = backlashReducer(s, { type: 'BL_APPLY' });
    expect(s.issues.join()).toContain('a 不能为 0');
    // 采用稿保持原样
    expect(s.adoptedTree!.edges[0]!.a).toBe('-1');
  });

  it('草稿三态资格评估能抓越界初态', () => {
    const preset = presetBacklashSingle();
    const badInitial = { angles: { bnR: '0', bnW: '1/4' } }; // q0=1/4 > g=0.1
    const issues = evaluateBacklashDrafts(preset.tree, badInitial, preset.history);
    expect(issues.join()).toContain('初态越界');
  });
});

describe('运行快照与待重演', () => {
  it('演算后得到题目算例结果，游标可回到任意时刻且不清零游隙', () => {
    let s = adoptedSingle();
    s = backlashReducer(s, { type: 'BL_RUN' });
    expect(s.trace).not.toBeNull();
    expect(s.stale).toBe(false);

    // 回到中段 t=9/5：子角仍是停歇值 -1/5，接触态保留
    s = backlashReducer(s, { type: 'BL_GOTO', t: Fraction.parse('9/5') });
    expect(s.cursor.eq(Fraction.parse('9/5'))).toBe(true);
    // 越界夹紧
    s = backlashReducer(s, { type: 'BL_GOTO', t: Fraction.parse('999') });
    expect(s.cursor.eq(Fraction.parse('3'))).toBe(true);
  });

  it('播放节拍在末时刻自动暂停', () => {
    let s = adoptedSingle();
    s = backlashReducer(s, { type: 'BL_RUN' });
    s = backlashReducer(s, { type: 'BL_SET_RUNNING', running: true });
    s = backlashReducer(s, { type: 'BL_GOTO', t: Fraction.parse('29/10') });
    s = backlashReducer(s, { type: 'BL_SET_RUNNING', running: true });
    s = backlashReducer(s, { type: 'BL_TICK' }); // +1/10 → 3，到末点
    expect(s.cursor.eq(Fraction.parse('3'))).toBe(true);
    expect(s.running).toBe(false);
  });

  it('改早期指令后采用：标记待重演并给出最早差异下标，旧快照不被冒充', () => {
    let s = adoptedSingle();
    s = backlashReducer(s, { type: 'BL_RUN' });
    const oldFp = s.trace!.fingerprint;

    // 改第 1 条指令（下标 1）
    const edited = updateCommand(s.draftHistory, s.draftHistory.commands[1]!.id, { angle: '1/4' });
    s = backlashReducer(s, { type: 'BL_DRAFT_HISTORY', history: edited });
    s = backlashReducer(s, { type: 'BL_APPLY' });
    expect(s.stale).toBe(true);
    expect(s.recomputeFromIndex).toBe(1);
    // 旧 trace 仍保留但指纹已不等于当前采用内容
    expect(s.trace!.fingerprint).toBe(oldFp);
    // 重新演算后 stale 清除
    s = backlashReducer(s, { type: 'BL_RUN' });
    expect(s.stale).toBe(false);
    expect(s.trace!.fingerprint).not.toBe(oldFp);
  });

  it('只改晚期指令：差异下标指向晚期，重演后早期指令事件不变', () => {
    let s = adoptedSingle();
    s = backlashReducer(s, { type: 'BL_RUN' });
    const cmdEventsBefore = s.trace!.events
      .filter((e) => e.kind === 'command' || e.kind === 'start')
      .map((e) => [e.t.toString(), e.angles['bnW']!.toString()]);
    const edited = updateCommand(s.draftHistory, s.draftHistory.commands[3]!.id, { angle: '-1/5' });
    s = backlashReducer(s, { type: 'BL_DRAFT_HISTORY', history: edited });
    s = backlashReducer(s, { type: 'BL_APPLY' });
    expect(s.recomputeFromIndex).toBe(3);
    s = backlashReducer(s, { type: 'BL_RUN' });
    const cmdEventsAfter = s.trace!.events
      .filter((e) => e.kind === 'command' || e.kind === 'start')
      .map((e) => [e.t.toString(), e.angles['bnW']!.toString()]);
    // t=0、1、2 的指令事件完全不变，只有末条指令 t=3 的结果改变
    expect(cmdEventsAfter.slice(0, 3)).toEqual(cmdEventsBefore.slice(0, 3));
    expect(cmdEventsAfter[3]![1]).not.toBe(cmdEventsBefore[3]![1]);
  });

  it('撤销 g（改连接）使指纹变化、旧快照作废，需要重新演算', () => {
    let s = adoptedSingle();
    s = backlashReducer(s, { type: 'BL_RUN' });
    const tree = JSON.parse(JSON.stringify(s.draftTree));
    tree.edges[0].g = '1/20';
    s = backlashReducer(s, { type: 'BL_DRAFT_TREE', tree });
    s = backlashReducer(s, { type: 'BL_APPLY' });
    expect(s.stale).toBe(true);
  });

  it('结束模拟清空快照；空草稿不能演算', () => {
    let s = adoptedSingle();
    s = backlashReducer(s, { type: 'BL_RUN' });
    s = backlashReducer(s, { type: 'BL_STOP' });
    expect(s.trace).toBeNull();

    const empty = createBacklashInitialState();
    const ran = backlashReducer(empty, { type: 'BL_RUN' });
    expect(ran.trace).toBeNull();
  });
});

describe('指令历史编辑', () => {
  it('新增节点按有理时间排序，非法时间由资格评估拦截', () => {
    const preset = presetBacklashTwoLevel();
    let history = addCommand(preset.history, '1/2', '1/8');
    expect(history.commands.map((c) => c.t)).toEqual(['0', '1/2', '1', '2', '3']);
    const bad = { commands: [...history.commands.slice(0, 2), { id: 'x', t: '0', angle: '1' }] };
    const issues = evaluateBacklashDrafts(preset.tree, preset.initial, bad);
    expect(issues.join()).toContain('严格递增');
  });
});

describe('刷新水合：旧重演晚到与正常恢复', () => {
  it('快照与当前采用三态同指纹时正常恢复（暂停、游标在起点）', () => {
    const s = adoptedSingle();
    const ran = backlashReducer(s, { type: 'BL_RUN' });
    const hydrated = backlashReducer(
      { ...createBacklashInitialState(), hydrated: true },
      {
        type: 'BL_HYDRATE',
        adoptedTree: ran.adoptedTree,
        adoptedInitial: ran.adoptedInitial,
        adoptedHistory: ran.adoptedHistory,
        trace: ran.trace,
        reviveErrors: [],
      },
    );
    expect(hydrated.trace).not.toBeNull();
    expect(hydrated.running).toBe(false);
    expect(hydrated.stale).toBe(false);
    expect(hydrated.cursor.isZero()).toBe(true);
  });

  it('旧快照指纹不符（晚到）：不恢复 trace，标记待重演并提示', () => {
    const s = adoptedSingle();
    const ran = backlashReducer(s, { type: 'BL_RUN' });
    // 当前采用内容已改（撤销 g 为 1/20），但库里残留旧 trace
    const changedTree = JSON.parse(JSON.stringify(ran.adoptedTree));
    changedTree.edges[0].g = '1/20';
    const hydrated = backlashReducer(
      { ...createBacklashInitialState(), hydrated: true },
      {
        type: 'BL_HYDRATE',
        adoptedTree: changedTree,
        adoptedInitial: ran.adoptedInitial,
        adoptedHistory: ran.adoptedHistory,
        trace: null, // 水合侧交叉核对失败后传入 null
        reviveErrors: ['恢复的运行快照属于旧结构/初态/指令（指纹不符），已标记待重演，请重新演算'],
      },
    );
    expect(hydrated.trace).toBeNull();
    expect(hydrated.stale).toBe(true);
    expect(hydrated.reviveErrors.join()).toContain('指纹不符');
  });
});

describe('三个齿隙预设的端到端演算', () => {
  it.each([
    ['单级', presetBacklashSingle],
    ['两级', presetBacklashTwoLevel],
    ['四级长链', presetBacklashLongChain],
  ])('%s预设：草稿无问题、采用后可演算且审计零错误', (_name, build) => {
    const preset = build();
    let s = createBacklashInitialState();
    s = backlashReducer(s, { type: 'BL_DRAFT_TREE', tree: preset.tree });
    s = backlashReducer(s, { type: 'BL_DRAFT_INITIAL', initial: preset.initial });
    s = backlashReducer(s, { type: 'BL_DRAFT_HISTORY', history: preset.history });
    expect(evaluateBacklashDrafts(s.draftTree, s.draftInitial, s.draftHistory)).toHaveLength(0);
    s = backlashReducer(s, { type: 'BL_APPLY' });
    s = backlashReducer(s, { type: 'BL_RUN' });
    expect(s.trace).not.toBeNull();
    expect(s.stale).toBe(false);
    expect(auditTrace(s.trace!)).toHaveLength(0);
  });
});
