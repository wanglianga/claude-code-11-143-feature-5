/**
 * 中央状态仓库（React useReducer + Context）。
 *
 * 三态分离（题目硬性要求）：
 *   1. 结构定义 draft：所有编辑先落在草稿，实时给出“待采用”求解预览；
 *   2. 约束资格 adopted：采用稿通过无冲突检查后才生效，带当时的求解结论；
 *   3. 模拟运行 sim：启动时对 adopted 拍快照，之后单步/时钟只改快照帧表，
 *      草稿与采用稿的后续编辑都不会改动运行中的轮角。
 *
 * 冲突编辑整次拒绝：apply 时若预览含冲突，adopted 保持不变并保留冲突清单。
 * 撤销/恢复按“已采用工程”为粒度，齿数与关系身份随整体快照回退。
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
import { solveProject } from '../engine/solver';
import { makeFrame, type Frame, type SimulationSnapshot } from '../engine/simulation';
import { Fraction } from '../engine/fraction';
import { cloneProject, frameTableToDto, reviveFrameTable } from '../engine/serialize';
import type { Project, SolverConflict, SolverResult } from '../engine/types';
import { idbGet, idbPut } from './db';

export interface SimState {
  snapshot: SimulationSnapshot;
  frames: Frame[];
  running: boolean;
  stepText: string;
}

interface AppState {
  draft: Project;
  adopted: Project | null;
  adoptedSolution: SolverResult | null;
  preview: SolverResult;
  undoStack: Project[];
  redoStack: Project[];
  sim: SimState | null;
  rejection: SolverConflict[] | null;
  selectedWheelId: string | null;
  hydrated: boolean;
}

type Action =
  | { type: 'DRAFT_REPLACE'; project: Project }
  | { type: 'APPLY' }
  | { type: 'DISCARD' }
  | { type: 'UNDO' }
  | { type: 'REDO' }
  | { type: 'SELECT'; wheelId: string | null }
  | { type: 'CLEAR_REJECTION' }
  | { type: 'SIM_START'; stepText: string }
  | { type: 'SIM_TICK' }
  | { type: 'SIM_SET_RUNNING'; running: boolean }
  | { type: 'SIM_GOTO'; index: number }
  | { type: 'SIM_STOP' }
  | { type: 'HYDRATE'; adopted: Project | null; undoStack: Project[]; sim: SimState | null };

const UNDO_LIMIT = 50;

function previewOf(project: Project): SolverResult {
  return solveProject(project);
}

function reducer(state: AppState, action: Action): AppState {
  switch (action.type) {
    case 'DRAFT_REPLACE':
      return { ...state, draft: action.project, preview: previewOf(action.project) };

    case 'APPLY': {
      if (state.preview.conflicts.length > 0) {
        // 整次拒绝：adopted、sim 全部保持原样
        return { ...state, rejection: state.preview.conflicts };
      }
      const adopted = cloneProject(state.draft);
      const undoStack = state.adopted
        ? [...state.undoStack, state.adopted].slice(-UNDO_LIMIT)
        : state.undoStack;
      return {
        ...state,
        adopted,
        adoptedSolution: state.preview,
        undoStack,
        redoStack: [],
        rejection: null,
      };
    }

    case 'DISCARD':
      return state.adopted
        ? { ...state, draft: cloneProject(state.adopted), preview: state.adoptedSolution!, rejection: null }
        : state;

    case 'UNDO': {
      if (state.undoStack.length === 0) return state;
      const previous = state.undoStack[state.undoStack.length - 1]!;
      const redoStack = state.adopted ? [...state.redoStack, state.adopted] : state.redoStack;
      const project = cloneProject(previous);
      return {
        ...state,
        adopted: project,
        adoptedSolution: previewOf(project),
        draft: cloneProject(project),
        undoStack: state.undoStack.slice(0, -1),
        redoStack,
        rejection: null,
      };
    }

    case 'REDO': {
      if (state.redoStack.length === 0) return state;
      const next = state.redoStack[state.redoStack.length - 1]!;
      const undoStack = state.adopted ? [...state.undoStack, state.adopted] : state.undoStack;
      const project = cloneProject(next);
      return {
        ...state,
        adopted: project,
        adoptedSolution: previewOf(project),
        draft: cloneProject(project),
        undoStack,
        redoStack: state.redoStack.slice(0, -1),
        rejection: null,
      };
    }

    case 'SELECT':
      return { ...state, selectedWheelId: action.wheelId };

    case 'CLEAR_REJECTION':
      return { ...state, rejection: null };

    case 'SIM_START': {
      if (!state.adopted || !state.adoptedSolution?.ok || state.sim) return state;
      let step: Fraction;
      try {
        step = Fraction.parse(action.stepText);
      } catch {
        return state;
      }
      if (step.isZero() || step.isNegative()) return state;
      const snapshot: SimulationSnapshot = {
        project: cloneProject(state.adopted),
        solution: state.adoptedSolution,
        step: step.toString(),
        startedAt: new Date().toISOString(),
      };
      const first = makeFrame(0, Fraction.ZERO, state.adoptedSolution.motions);
      return {
        ...state,
        sim: { snapshot, frames: [first], running: true, stepText: step.toString() },
      };
    }

    case 'SIM_TICK': {
      if (!state.sim || !state.sim.running) return state;
      const step = Fraction.parse(state.sim.stepText);
      const last = state.sim.frames[state.sim.frames.length - 1]!;
      const next = makeFrame(
        last.index + 1,
        last.time.add(step),
        state.sim.snapshot.solution.motions,
      );
      return { ...state, sim: { ...state.sim, frames: [...state.sim.frames, next] } };
    }

    case 'SIM_SET_RUNNING':
      return state.sim ? { ...state, sim: { ...state.sim, running: action.running } } : state;

    case 'SIM_GOTO': {
      if (!state.sim) return state;
      const index = Math.max(0, action.index);
      const step = Fraction.parse(state.sim.stepText);
      const frames: Frame[] = [];
      for (let i = 0; i <= index; i++) {
        frames.push(makeFrame(i, step.mul(Fraction.of(i)), state.sim.snapshot.solution.motions));
      }
      return { ...state, sim: { ...state.sim, frames, running: false } };
    }

    case 'SIM_STOP':
      return { ...state, sim: null };

    case 'HYDRATE':
      return {
        ...state,
        adopted: action.adopted,
        adoptedSolution: action.adopted ? previewOf(action.adopted) : null,
        draft: action.adopted ? cloneProject(action.adopted) : state.draft,
        preview: action.adopted ? previewOf(action.adopted) : state.preview,
        undoStack: action.undoStack,
        sim: action.sim,
        hydrated: true,
      };

    default:
      return state;
  }
}

const emptyProject: Project = { version: 1, wheels: [], relations: [], drives: [] };

/** 导出供测试构造初始态。 */
export function createInitialState(): AppState {
  return {
    draft: cloneProject(emptyProject),
    adopted: null,
    adoptedSolution: null,
    preview: previewOf(emptyProject),
    undoStack: [],
    redoStack: [],
    sim: null,
    rejection: null,
    selectedWheelId: null,
    hydrated: false,
  };
}

/** 纯 reducer 导出，便于测试与复算。 */
export function storeReducer(state: AppState, action: Action): AppState {
  return reducer(state, action);
}

interface StoreApi {
  state: AppState;
  dispatch: React.Dispatch<Action>;
}

const StoreContext = createContext<StoreApi | null>(null);

export function StoreProvider({ children, initialState }: { children: ReactNode; initialState?: AppState }) {
  const [state, dispatch] = useReducer(reducer, initialState ?? createInitialState());
  const hydrating = useRef(true);

  // 首次挂载：从 IndexedDB 恢复已采用工程、撤销栈与帧表
  useEffect(() => {
    // 测试或外部注入的已是完整状态，不再触发恢复
    if (initialState?.hydrated) {
      hydrating.current = false;
      return;
    }
    if (typeof indexedDB === 'undefined') {
      hydrating.current = false;
      dispatch({ type: 'HYDRATE', adopted: null, undoStack: [], sim: null });
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const [adopted, undoStack, savedSimDto] = await Promise.all([
          idbGet<Project>('adopted-project'),
          idbGet<Project[]>('history'),
          idbGet<unknown>('frame-table'),
        ]);
        if (cancelled) return;
        let savedSim: SimState | null = null;
        if (savedSimDto) {
          // 恢复即重新求解 + 逐帧有理复算；复算失败的帧表不恢复
          const revived = reviveFrameTable(savedSimDto);
          if (revived.ok) {
            savedSim = {
              snapshot: revived.table.snapshot,
              frames: revived.table.frames,
              running: false, // 刷新恢复后一律暂停
              stepText: revived.table.snapshot.step,
            };
          }
        }
        dispatch({
          type: 'HYDRATE',
          adopted: adopted ?? null,
          undoStack: Array.isArray(undoStack) ? undoStack : [],
          sim: savedSim,
        });
      } finally {
        hydrating.current = false;
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // 持久化：已采用工程与撤销栈
  useEffect(() => {
    if (!state.hydrated) return;
    if (state.adopted) void idbPut('adopted-project', state.adopted);
    void idbPut('history', state.undoStack);
  }, [state.adopted, state.undoStack, state.hydrated]);

  // 持久化：模拟帧表（Fraction 全部转字符串 DTO），刷新后可重读复算
  useEffect(() => {
    if (!state.hydrated || !state.sim) return;
    void idbPut(
      'frame-table',
      frameTableToDto({ snapshot: state.sim.snapshot, frames: state.sim.frames }),
    );
  }, [state.sim, state.hydrated]);

  const value = useMemo(() => ({ state, dispatch }), [state]);
  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore(): StoreApi {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore 必须在 StoreProvider 内使用');
  return ctx;
}
