/**
 * 齿隙模式中央仓库（React useReducer + Context）。
 *
 * 四类数据分别保存、分别持久化（题目硬性要求）：
 *   1. 结构 tree（单根有向传动树）；
 *   2. 初接触状态 initial（逐成员初始角，逐边验界）；
 *   3. 指令历史 history（时间严格递增的有理角节点）；
 *   4. 运行快照 trace（从已采用的 1~3 完整演算得到的分段仿射时间线与事件表）。
 *
 * 草稿/采用/运行三层隔离：编辑只改草稿；采用前必须通过结构、历史、初态全部校验；
 * 改早期指令后旧 trace 不被悄悄复用，而是标记“待重演”，并给出最早差异下标作为重算范围。
 * 刷新恢复时 trace 必须通过指纹核对 + 从初接触状态完整重演，任一不符即作废。
 */
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  type ReactNode,
} from 'react';
import { Fraction } from '../engine/fraction';
import {
  backlashFingerprint,
  backlashTraceToDto,
  compileBacklashTree,
  firstChangedCommandIndex,
  reviveBacklashTrace,
  runBacklash,
  validateCommands,
  validateInitialState,
  type BacklashCommandHistory,
  type BacklashInitialState,
  type BacklashTrace,
  type BacklashTree,
  type BacklashTraceDto,
} from '../engine/backlash';
import { idbDelete, idbGet, idbPut } from './db';

export type AppMode = 'ideal' | 'backlash';

export interface BacklashAppState {
  mode: AppMode;
  hydrated: boolean;
  // 草稿三态
  draftTree: BacklashTree;
  draftInitial: BacklashInitialState;
  draftHistory: BacklashCommandHistory;
  // 已采用三态
  adoptedTree: BacklashTree | null;
  adoptedInitial: BacklashInitialState | null;
  adoptedHistory: BacklashCommandHistory | null;
  // 运行快照
  trace: BacklashTrace | null;
  running: boolean;
  cursor: Fraction;
  stepText: string;
  /** 采用内容相对运行快照已变化：后续状态待重演，旧 trace 不得被当作当前结果。 */
  stale: boolean;
  /** 重算范围提示：最早发生差异的指令下标。 */
  recomputeFromIndex: number | null;
  issues: string[];
  reviveErrors: string[];
}

type Action =
  | { type: 'BL_SET_MODE'; mode: AppMode }
  | { type: 'BL_DRAFT_TREE'; tree: BacklashTree }
  | { type: 'BL_DRAFT_INITIAL'; initial: BacklashInitialState }
  | { type: 'BL_DRAFT_HISTORY'; history: BacklashCommandHistory }
  | { type: 'BL_APPLY' }
  | { type: 'BL_DISCARD' }
  | { type: 'BL_CLEAR_ISSUES' }
  | { type: 'BL_RUN' }
  | { type: 'BL_TICK' }
  | { type: 'BL_SET_RUNNING'; running: boolean }
  | { type: 'BL_GOTO'; t: Fraction }
  | { type: 'BL_SET_STEP'; stepText: string }
  | { type: 'BL_STOP' }
  | {
      type: 'BL_HYDRATE';
      adoptedTree: BacklashTree | null;
      adoptedInitial: BacklashInitialState | null;
      adoptedHistory: BacklashCommandHistory | null;
      trace: BacklashTrace | null;
      reviveErrors: string[];
    };

const emptyTree: BacklashTree = { version: 1, rootId: '', nodes: [], edges: [] };
const emptyInitial: BacklashInitialState = { angles: {} };
const emptyHistory: BacklashCommandHistory = { commands: [] };

/** 对草稿三态做完整校验，返回可直接展示的问题清单（空数组 = 具备采用/演算资格）。 */
export function evaluateBacklashDrafts(
  tree: BacklashTree,
  initial: BacklashInitialState,
  history: BacklashCommandHistory,
): string[] {
  const issues: string[] = [];
  const compiled = compileBacklashTree(tree);
  if (!compiled.ok) return compiled.issues.map((i) => i.message);
  issues.push(...validateCommands(history.commands).map((i) => i.message));
  const init = validateInitialState(compiled.compiled, initial, history.commands);
  if (!init.ok) issues.push(...init.issues.map((i) => i.message));
  return issues;
}

/** 草稿是否相对已采用三态有未采用修改（演算只跑采用稿，提示用户先采用）。 */
export function backlashDraftsDirty(state: BacklashAppState): boolean {
  if (!state.adoptedTree || !state.adoptedInitial || !state.adoptedHistory) {
    return state.draftTree.nodes.length > 0 || state.draftHistory.commands.length > 0;
  }
  const draftFp = backlashFingerprint(state.draftTree, state.draftInitial, state.draftHistory.commands);
  const adoptedFp = backlashFingerprint(state.adoptedTree, state.adoptedInitial, state.adoptedHistory.commands);
  return draftFp !== adoptedFp;
}

function reducer(state: BacklashAppState, action: Action): BacklashAppState {
  switch (action.type) {
    case 'BL_SET_MODE':
      return { ...state, mode: action.mode };

    case 'BL_DRAFT_TREE':
      return { ...state, draftTree: action.tree };
    case 'BL_DRAFT_INITIAL':
      return { ...state, draftInitial: action.initial };
    case 'BL_DRAFT_HISTORY':
      return { ...state, draftHistory: action.history };

    case 'BL_APPLY': {
      const issues = evaluateBacklashDrafts(state.draftTree, state.draftInitial, state.draftHistory);
      if (issues.length > 0) return { ...state, issues };
      let recomputeFromIndex: number | null = null;
      if (state.adoptedHistory && state.trace) {
        recomputeFromIndex = firstChangedCommandIndex(state.adoptedHistory.commands, state.draftHistory.commands);
      }
      const fp = backlashFingerprint(state.draftTree, state.draftInitial, state.draftHistory.commands);
      const stale = state.trace !== null && state.trace.fingerprint !== fp;
      return {
        ...state,
        adoptedTree: JSON.parse(JSON.stringify(state.draftTree)) as BacklashTree,
        adoptedInitial: JSON.parse(JSON.stringify(state.draftInitial)) as BacklashInitialState,
        adoptedHistory: JSON.parse(JSON.stringify(state.draftHistory)) as BacklashCommandHistory,
        issues: [],
        stale,
        recomputeFromIndex: stale ? recomputeFromIndex : null,
      };
    }

    case 'BL_DISCARD':
      return state.adoptedTree
        ? {
            ...state,
            draftTree: JSON.parse(JSON.stringify(state.adoptedTree)) as BacklashTree,
            draftInitial: JSON.parse(JSON.stringify(state.adoptedInitial!)) as BacklashInitialState,
            draftHistory: JSON.parse(JSON.stringify(state.adoptedHistory!)) as BacklashCommandHistory,
            issues: [],
          }
        : state;

    case 'BL_CLEAR_ISSUES':
      return { ...state, issues: [], reviveErrors: [] };

    case 'BL_RUN': {
      if (!state.adoptedTree || !state.adoptedInitial || !state.adoptedHistory) return state;
      const issues = evaluateBacklashDrafts(state.adoptedTree, state.adoptedInitial, state.adoptedHistory);
      if (issues.length > 0) return { ...state, issues };
      try {
        const trace = runBacklash(state.adoptedTree, state.adoptedInitial, state.adoptedHistory);
        const first = trace.commands[0]!;
        return {
          ...state,
          trace,
          running: false,
          cursor: Fraction.parse(first.t),
          stale: false,
          recomputeFromIndex: null,
          issues: [],
        };
      } catch (e) {
        return { ...state, issues: ['演算失败：' + (e as Error).message] };
      }
    }

    case 'BL_TICK': {
      if (!state.trace || !state.running) return state;
      let step: Fraction;
      try {
        step = Fraction.parse(state.stepText);
      } catch {
        return state;
      }
      if (step.isZero() || step.isNegative()) return state;
      const end = Fraction.parse(state.trace.commands[state.trace.commands.length - 1]!.t);
      const next = state.cursor.add(step);
      const clamped = end.sub(next).isNegative() ? end : next;
      return { ...state, cursor: clamped, running: !clamped.eq(end) ? state.running : false };
    }

    case 'BL_SET_RUNNING':
      return state.trace ? { ...state, running: action.running } : state;

    case 'BL_GOTO': {
      if (!state.trace) return state;
      const start = Fraction.parse(state.trace.commands[0]!.t);
      const end = Fraction.parse(state.trace.commands[state.trace.commands.length - 1]!.t);
      const t = action.t.sub(start).isNegative() ? start : end.sub(action.t).isNegative() ? end : action.t;
      // 回到任意历史时刻：只移动游标，接触态由时间线现算，绝不清零游隙
      return { ...state, cursor: t, running: false };
    }

    case 'BL_SET_STEP':
      return { ...state, stepText: action.stepText };

    case 'BL_STOP':
      return { ...state, trace: null, running: false, stale: false, recomputeFromIndex: null };

    case 'BL_HYDRATE':
      return {
        ...state,
        adoptedTree: action.adoptedTree,
        adoptedInitial: action.adoptedInitial,
        adoptedHistory: action.adoptedHistory,
        draftTree: action.adoptedTree
          ? (JSON.parse(JSON.stringify(action.adoptedTree)) as BacklashTree)
          : state.draftTree,
        draftInitial: action.adoptedInitial
          ? (JSON.parse(JSON.stringify(action.adoptedInitial)) as BacklashInitialState)
          : state.draftInitial,
        draftHistory: action.adoptedHistory
          ? (JSON.parse(JSON.stringify(action.adoptedHistory)) as BacklashCommandHistory)
          : state.draftHistory,
        trace: action.trace,
        cursor: action.trace ? Fraction.parse(action.trace.commands[0]!.t) : state.cursor,
        running: false, // 刷新恢复后一律暂停，但接触态完整保留在 trace 内
        // 曾有快照却恢复失败（指纹不符/重演不符）时，提示采用内容待重演
        stale: action.reviveErrors.length > 0 && action.adoptedTree !== null,
        recomputeFromIndex: null,
        reviveErrors: action.reviveErrors,
        hydrated: true,
      };

    default:
      return state;
  }
}

export function createBacklashInitialState(): BacklashAppState {
  return {
    mode: 'ideal',
    hydrated: false,
    draftTree: JSON.parse(JSON.stringify(emptyTree)) as BacklashTree,
    draftInitial: JSON.parse(JSON.stringify(emptyInitial)) as BacklashInitialState,
    draftHistory: JSON.parse(JSON.stringify(emptyHistory)) as BacklashCommandHistory,
    adoptedTree: null,
    adoptedInitial: null,
    adoptedHistory: null,
    trace: null,
    running: false,
    cursor: Fraction.ZERO,
    stepText: '1/10',
    stale: false,
    recomputeFromIndex: null,
    issues: [],
    reviveErrors: [],
  };
}

export function backlashReducer(state: BacklashAppState, action: Action): BacklashAppState {
  return reducer(state, action);
}

interface BacklashStoreApi {
  state: BacklashAppState;
  dispatch: React.Dispatch<Action>;
}

const BacklashStoreContext = createContext<BacklashStoreApi | null>(null);

export function BacklashStoreProvider({
  children,
  initialState,
}: {
  children: ReactNode;
  initialState?: BacklashAppState;
}) {
  const [state, dispatch] = useReducer(reducer, initialState ?? createBacklashInitialState());
  const hydrating = useRef(true);

  // 首次挂载：恢复已采用三态与运行快照（快照需指纹核对 + 完整重演）
  useEffect(() => {
    if (initialState?.hydrated) {
      hydrating.current = false;
      return;
    }
    if (typeof indexedDB === 'undefined') {
      hydrating.current = false;
      dispatch({
        type: 'BL_HYDRATE',
        adoptedTree: null,
        adoptedInitial: null,
        adoptedHistory: null,
        trace: null,
        reviveErrors: [],
      });
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const [adoptedTree, adoptedInitial, adoptedHistory, traceDto] = await Promise.all([
          idbGet<BacklashTree>('backlash-tree'),
          idbGet<BacklashInitialState>('backlash-initial'),
          idbGet<BacklashCommandHistory>('backlash-commands'),
          idbGet<BacklashTraceDto>('backlash-trace'),
        ]);
        if (cancelled) return;
        let trace: BacklashTrace | null = null;
        const reviveErrors: string[] = [];
        if (traceDto) {
          const verdict = reviveBacklashTrace(traceDto);
          if (!verdict.ok) {
            reviveErrors.push(...verdict.errors);
            void idbDelete('backlash-trace');
          } else if (adoptedTree && adoptedInitial && adoptedHistory) {
            // 交叉核对：旧重演快照必须与“当前采用三态”同指纹，否则属于晚到的旧结果，作废待重演
            const currentFp = backlashFingerprint(adoptedTree, adoptedInitial, adoptedHistory.commands);
            if (verdict.trace.fingerprint !== currentFp) {
              trace = null;
              reviveErrors.push('恢复的运行快照属于旧结构/初态/指令（指纹不符），已标记待重演，请重新演算');
              void idbDelete('backlash-trace');
            } else {
              trace = verdict.trace;
            }
          } else {
            trace = verdict.trace;
          }
        }
        dispatch({
          type: 'BL_HYDRATE',
          adoptedTree: adoptedTree ?? null,
          adoptedInitial: adoptedInitial ?? null,
          adoptedHistory: adoptedHistory ?? null,
          trace,
          reviveErrors,
        });
      } finally {
        hydrating.current = false;
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [initialState]);

  // 已采用三态分别持久化
  useEffect(() => {
    if (!state.hydrated || !state.adoptedTree) return;
    void idbPut('backlash-tree', state.adoptedTree);
  }, [state.adoptedTree, state.hydrated]);
  useEffect(() => {
    if (!state.hydrated || !state.adoptedInitial) return;
    void idbPut('backlash-initial', state.adoptedInitial);
  }, [state.adoptedInitial, state.hydrated]);
  useEffect(() => {
    if (!state.hydrated || !state.adoptedHistory) return;
    void idbPut('backlash-commands', state.adoptedHistory);
  }, [state.adoptedHistory, state.hydrated]);

  // 运行快照持久化（恢复侧 revive 会做指纹核对 + 从初接触状态完整重演）；结束模拟则删除旧快照
  useEffect(() => {
    if (!state.hydrated) return;
    if (state.trace) void idbPut('backlash-trace', backlashTraceToDto(state.trace));
    else void idbDelete('backlash-trace');
  }, [state.trace, state.hydrated]);

  const value = useMemo(() => ({ state, dispatch }), [state]);
  return <BacklashStoreContext.Provider value={value}>{children}</BacklashStoreContext.Provider>;
}

export function useBacklashStore(): BacklashStoreApi {
  const ctx = useContext(BacklashStoreContext);
  if (!ctx) throw new Error('useBacklashStore 必须在 BacklashStoreProvider 内使用');
  return ctx;
}
