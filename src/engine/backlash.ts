/**
 * 准静态齿隙（backlash）模式引擎——无惯性教具规则，不宣称真实受力。
 *
 * 结构约束（硬性）：
 *   - 只接受由一根驱动轴（根 rootId）出发的有向传动树；
 *   - 每个非根成员恰有一条父连接（childId 唯一），根没有父连接；
 *   - 不接闭环、不接多驱动、不接受孤岛：从根不可达的成员一律判非法；
 *   - 每条连接保存有理系数 a（非零）、相位 b、半间隙 g（非负）。
 *
 * 游隙定义：q = θ子 − a·θ父 − b，恒要求 q ∈ [−g, g]。
 *   - 推进时先保子角不动：dq = −a·dθ父；
 *   - q 将越上界 +g：此后贴上界 θ子 = aθ父 + b + g；
 *   - q 将越下界 −g：此后贴下界 θ子 = aθ父 + b − g；
 *   - 界内保持原子角（停歇 dwell）。
 *
 * 驱动历史是时间严格递增的有理角节点，节点间线性变化；方向改变必须落在历史节点上，
 * 引擎逐单调分段处理，绝不从首尾角一次跳算。每个单调驱动段内，子输出只可能单调或停歇。
 *
 * 全程 bigint 有理运算，无浮点、无容差。
 */
import { Fraction } from './fraction';

// ---------------------------------------------------------------------------
// 数据模型（落盘形态：全部有理值为分数字符串）
// ---------------------------------------------------------------------------

export interface BacklashNode {
  id: string;
  label: string;
  /** 画板坐标，仅用于 SVG 示意，不参与运动学判断。 */
  x: number;
  y: number;
}

export interface BacklashEdge {
  id: string;
  parentId: string;
  childId: string;
  /** 有理传动系数，非零。 */
  a: string;
  /** 有理相位常数 b（圈）。 */
  b: string;
  /** 有理半间隙 g（圈），非负。 */
  g: string;
}

export interface BacklashTree {
  version: 1;
  rootId: string;
  nodes: BacklashNode[];
  edges: BacklashEdge[];
}

export interface BacklashCommand {
  id: string;
  /** 有理时间（秒），序列内严格递增。 */
  t: string;
  /** 根轴在该时刻的有理角（圈，不回绕）。 */
  angle: string;
}

export interface BacklashCommandHistory {
  commands: BacklashCommand[];
}

/** 初接触状态：用户给出的每个成员初始角（圈，不回绕），在首个指令时刻逐边验界。 */
export interface BacklashInitialState {
  angles: Record<string, string>;
}

export type ContactSide = 'upper' | 'lower' | 'free';

export interface BacklashIssue {
  subjectType: 'edge' | 'node' | 'root' | 'history' | 'initial';
  subjectId?: string;
  message: string;
}

// ---------------------------------------------------------------------------
// 编译后的内部形态（Fraction 化）
// ---------------------------------------------------------------------------

interface EdgeF {
  id: string;
  parentId: string;
  childId: string;
  a: Fraction;
  b: Fraction;
  g: Fraction;
}

export interface CompiledTree {
  tree: BacklashTree;
  rootId: string;
  nodeIds: string[];
  /** childId -> 唯一父连接 */
  childEdge: Map<string, EdgeF>;
  /** parentId -> 孩子 id（按边声明顺序） */
  children: Map<string, string[]>;
  /** 根在前的传播顺序（BFS），保证父先于子。 */
  order: string[];
  edges: EdgeF[];
}

// ---------------------------------------------------------------------------
// 结构校验与编译
// ---------------------------------------------------------------------------

export function compileBacklashTree(
  tree: BacklashTree,
): { ok: true; compiled: CompiledTree } | { ok: false; issues: BacklashIssue[] } {
  const issues: BacklashIssue[] = [];
  const nodeIds = new Set<string>();
  for (const n of tree.nodes) {
    if (!n.id || typeof n.id !== 'string') {
      issues.push({ subjectType: 'node', message: '存在缺少 id 的成员' });
      continue;
    }
    if (nodeIds.has(n.id)) issues.push({ subjectType: 'node', subjectId: n.id, message: `成员编号重复: ${n.id}` });
    nodeIds.add(n.id);
  }
  if (!nodeIds.has(tree.rootId)) {
    issues.push({ subjectType: 'root', subjectId: tree.rootId, message: `根成员 ${String(tree.rootId)} 不在成员列表中，驱动树必须由一根真实存在的驱动轴出发` });
  }

  const edgeIds = new Set<string>();
  const rawEdges: EdgeF[] = [];
  const incoming = new Map<string, EdgeF>();
  for (const e of tree.edges) {
    if (!e.id || edgeIds.has(e.id)) {
      issues.push({ subjectType: 'edge', subjectId: e.id, message: `连接编号缺失或重复: ${String(e.id)}` });
      continue;
    }
    edgeIds.add(e.id);
    if (!nodeIds.has(e.parentId) || !nodeIds.has(e.childId)) {
      issues.push({ subjectType: 'edge', subjectId: e.id, message: `连接 ${e.id} 引用了不存在的成员` });
      continue;
    }
    if (e.parentId === e.childId) {
      issues.push({ subjectType: 'edge', subjectId: e.id, message: `连接 ${e.id} 两端不能是同一成员` });
      continue;
    }
    let a: Fraction;
    let b: Fraction;
    let g: Fraction;
    try {
      a = Fraction.parse(e.a);
    } catch {
      issues.push({ subjectType: 'edge', subjectId: e.id, message: `连接 ${e.id} 的系数 a 不是合法有理数: ${e.a}` });
      continue;
    }
    if (a.isZero()) {
      issues.push({ subjectType: 'edge', subjectId: e.id, message: `连接 ${e.id} 的系数 a 不能为 0（否则父角不参与传动）` });
      continue;
    }
    try {
      b = Fraction.parse(e.b);
    } catch {
      issues.push({ subjectType: 'edge', subjectId: e.id, message: `连接 ${e.id} 的相位 b 不是合法有理数: ${e.b}` });
      continue;
    }
    try {
      g = Fraction.parse(e.g);
    } catch {
      issues.push({ subjectType: 'edge', subjectId: e.id, message: `连接 ${e.id} 的半间隙 g 不是合法有理数: ${e.g}` });
      continue;
    }
    if (g.isNegative()) {
      issues.push({ subjectType: 'edge', subjectId: e.id, message: `连接 ${e.id} 的半间隙 g 不能为负: ${e.g}` });
      continue;
    }
    const ef: EdgeF = { id: e.id, parentId: e.parentId, childId: e.childId, a, b, g };
    rawEdges.push(ef);
    const prior = incoming.get(e.childId);
    if (prior) {
      issues.push({
        subjectType: 'edge',
        subjectId: e.id,
        message: `成员 ${e.childId} 已有父连接 ${prior.id}，每个非根成员恰有一条父连接；多父/合流在无动力学规则时无法分配，拒绝`,
      });
    } else {
      incoming.set(e.childId, ef);
    }
  }

  if (incoming.has(tree.rootId)) {
    const e = incoming.get(tree.rootId)!;
    issues.push({ subjectType: 'root', subjectId: tree.rootId, message: `根成员 ${tree.rootId} 不能再有父连接 ${e.id}，驱动轴只接受历史指令驱动` });
  }

  // 从根 BFS：不可达成员 = 闭环残段 / 孤岛 / 多驱动分量，一律拒绝
  const children = new Map<string, string[]>();
  for (const id of nodeIds) children.set(id, []);
  for (const e of rawEdges) children.get(e.parentId)?.push(e.childId);
  const order: string[] = [];
  const reachable = new Set<string>();
  if (nodeIds.has(tree.rootId)) {
    const queue = [tree.rootId];
    reachable.add(tree.rootId);
    while (queue.length > 0) {
      const cur = queue.shift()!;
      order.push(cur);
      for (const kid of children.get(cur) ?? []) {
        if (reachable.has(kid)) {
          // 父连接唯一时仍出现回头路，只可能是环上的节点
          issues.push({ subjectType: 'edge', message: `检测到指向已访问成员 ${kid} 的连接，传动树不接受闭环` });
          continue;
        }
        reachable.add(kid);
        queue.push(kid);
      }
    }
  }
  for (const id of nodeIds) {
    if (!reachable.has(id)) {
      issues.push({
        subjectType: 'node',
        subjectId: id,
        message: `成员 ${id} 从根 ${tree.rootId} 不可达：可能处于闭环、孤岛或另有驱动轴；本模式只接受单根有向传动树`,
      });
    }
  }

  if (issues.length > 0) return { ok: false, issues };
  return {
    ok: true,
    compiled: {
      tree,
      rootId: tree.rootId,
      nodeIds: order,
      childEdge: incoming,
      children,
      order,
      edges: rawEdges,
    },
  };
}

// ---------------------------------------------------------------------------
// 指令历史与初接触状态校验
// ---------------------------------------------------------------------------

export function validateCommands(commands: BacklashCommand[]): BacklashIssue[] {
  const issues: BacklashIssue[] = [];
  if (!Array.isArray(commands) || commands.length === 0) {
    issues.push({ subjectType: 'history', message: '驱动历史至少需要一个有理角节点' });
    return issues;
  }
  let prevT: Fraction | null = null;
  const ids = new Set<string>();
  for (const c of commands) {
    if (!c.id || ids.has(c.id)) issues.push({ subjectType: 'history', subjectId: c.id, message: `指令节点 id 缺失或重复: ${String(c.id)}` });
    ids.add(c.id);
    let t: Fraction;
    try {
      t = Fraction.parse(c.t);
    } catch {
      issues.push({ subjectType: 'history', subjectId: c.id, message: `指令 ${c.id} 的时间不是合法有理数: ${c.t}` });
      continue;
    }
    try {
      Fraction.parse(c.angle);
    } catch {
      issues.push({ subjectType: 'history', subjectId: c.id, message: `指令 ${c.id} 的根角不是合法有理数: ${c.angle}` });
      continue;
    }
    if (prevT !== null && (t.sub(prevT).isNegative() || t.eq(prevT))) {
      issues.push({ subjectType: 'history', subjectId: c.id, message: `指令时间必须严格递增：${c.t} 不晚于前一节点 ${prevT.toString()}` });
    }
    prevT = t;
  }
  return issues;
}

/**
 * 初态验界：用户给出全部成员的初始角，逐条连接计算
 * q0 = θ子 − aθ父 − b，要求 −g ≤ q0 ≤ g。
 * 根初始角还必须与首个指令节点的根角精确相等（初态就锚定在首条历史时刻）。
 */
export function validateInitialState(
  compiled: CompiledTree,
  initial: BacklashInitialState,
  commands: BacklashCommand[],
): { ok: true; angles: Map<string, Fraction> } | { ok: false; issues: BacklashIssue[] } {
  const issues: BacklashIssue[] = [];
  const angles = new Map<string, Fraction>();
  for (const id of compiled.nodeIds) {
    const raw = initial.angles[id];
    if (raw === undefined) {
      issues.push({ subjectType: 'initial', subjectId: id, message: `缺少成员 ${id} 的初始角，初接触状态必须逐成员给出` });
      continue;
    }
    try {
      angles.set(id, Fraction.parse(raw));
    } catch {
      issues.push({ subjectType: 'initial', subjectId: id, message: `成员 ${id} 的初始角不是合法有理数: ${raw}` });
    }
  }
  if (commands.length > 0) {
    try {
      const firstAngle = Fraction.parse(commands[0]!.angle);
      const rootAngle = angles.get(compiled.rootId);
      if (rootAngle !== undefined && !rootAngle.eq(firstAngle)) {
        issues.push({
          subjectType: 'initial',
          subjectId: compiled.rootId,
          message: `根初始角 ${rootAngle.toString()} 必须与首条指令角 ${firstAngle.toString()} 精确相等`,
        });
      }
    } catch {
      // 指令角非法已由 validateCommands 记录
    }
  }
  for (const e of compiled.edges) {
    const tp = angles.get(e.parentId);
    const tc = angles.get(e.childId);
    if (tp === undefined || tc === undefined) continue;
    const q = tc.sub(e.a.mul(tp)).sub(e.b);
    // q > g（即 g−q<0）或 q < −g 均为越界
    if (e.g.sub(q).isNegative() || q.sub(e.g.neg()).isNegative()) {
      issues.push({
        subjectType: 'edge',
        subjectId: e.id,
        message: `连接 ${e.id} 初态越界：q0=${q.toString()} 不在 [−g, g]=[${e.g.neg().toString()}, ${e.g.toString()}] 内，该初接触状态不合法`,
      });
    }
  }
  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, angles };
}

// ---------------------------------------------------------------------------
// 分段仿射时间线
// ---------------------------------------------------------------------------

/** θ(t) = theta0 + slope·(t − t0)，t ∈ [t0, t1]；slope=0 即停歇段。 */
export interface TimelineSegment {
  t0: Fraction;
  t1: Fraction;
  theta0: Fraction;
  slope: Fraction;
}

export interface NodeTimeline {
  nodeId: string;
  segments: TimelineSegment[];
}

export type EdgeOutcome = 'no-motion' | 'dormant' | 'touch-at-end' | 'split';

export interface EdgeVisit {
  edgeId: string;
  t0: Fraction;
  t1: Fraction;
  /** 本段父角增量。 */
  parentDelta: Fraction;
  /** 父角方向：+1 递增 / −1 递减 / 0 不动。 */
  direction: 1 | -1 | 0;
  outcome: EdgeOutcome;
  /** split / touch-at-end 时的贴边切换时刻。 */
  switchTime?: Fraction;
  /** 切换后接触哪一侧。 */
  switchSide?: ContactSide;
}

export interface EdgeBreakpoint {
  edgeId: string;
  t: Fraction;
  side: ContactSide;
}

export interface BacklashEvent {
  index: number;
  t: Fraction;
  kind: 'start' | 'command' | 'breakpoint';
  angles: Record<string, Fraction>;
  edgeStates: Record<string, { q: Fraction; contact: ContactSide }>;
}

export interface BacklashTrace {
  fingerprint: string;
  tree: BacklashTree;
  initial: BacklashInitialState;
  commands: BacklashCommand[];
  events: BacklashEvent[];
  timelines: Record<string, NodeTimeline>;
  edgeBreakpoints: EdgeBreakpoint[];
  accessLog: EdgeVisit[];
  /** 代价记录：连接访问次数、映射断点总数、单调分段数。 */
  cost: { edgeVisits: number; breakpoints: number; commandSegments: number };
}

function signOf(f: Fraction): 1 | -1 | 0 {
  if (f.isZero()) return 0;
  return f.isNegative() ? -1 : 1;
}

function contactOf(q: Fraction, g: Fraction): ContactSide {
  if (q.eq(g)) return 'upper';
  if (q.eq(g.neg())) return 'lower';
  return 'free';
}

/** 在分段仿射时间线上精确采样时刻 t（要求 t 落在时间线范围内）。 */
export function sampleTimeline(tl: NodeTimeline, t: Fraction): Fraction {
  const segs = tl.segments;
  for (const s of segs) {
    const afterStart = t.sub(s.t0).isNegative() === false;
    const beforeEnd = s.t1.sub(t).isNegative() === false;
    if (afterStart && beforeEnd) {
      return s.theta0.add(s.slope.mul(t.sub(s.t0)));
    }
  }
  throw new Error(`采样时刻 ${t.toString()} 不在时间线 ${tl.nodeId} 范围内`);
}

export interface TraceSample {
  t: Fraction;
  angles: Record<string, Fraction>;
  edgeStates: Record<string, { q: Fraction; contact: ContactSide }>;
}

/**
 * 在历史范围内任意时刻采样整条树：角与各边游隙/接触侧都由分段仿射时间线现算，
 * 因此“回到中段”读到的是当时的真实接触态，绝不会把游隙清零。
 */
export function sampleTrace(trace: BacklashTrace, t: Fraction): TraceSample {
  const angles: Record<string, Fraction> = {};
  for (const id of Object.keys(trace.timelines)) angles[id] = sampleTimeline(trace.timelines[id]!, t);
  const edgeStates: TraceSample['edgeStates'] = {};
  for (const e of trace.tree.edges) {
    const tp = angles[e.parentId]!;
    const tc = angles[e.childId]!;
    const a = Fraction.parse(e.a);
    const b = Fraction.parse(e.b);
    const g = Fraction.parse(e.g);
    const q = tc.sub(a.mul(tp)).sub(b);
    edgeStates[e.id] = { q, contact: q.eq(g) ? 'upper' : q.eq(g.neg()) ? 'lower' : 'free' };
  }
  return { t, angles, edgeStates };
}

/** 历史首/末时刻。 */
export function traceTimeBounds(trace: BacklashTrace): { t0: Fraction; tEnd: Fraction } {
  const first = trace.commands[0]!;
  const last = trace.commands[trace.commands.length - 1]!;
  return { t0: Fraction.parse(first.t), tEnd: Fraction.parse(last.t) };
}

/**
 * 核心推进：沿树逐边把父时间线映射为子时间线。
 * 对父时间线的每个单调分段，先假设子角不动计算游隙消耗，
 * 越界则在精确有理切换点拆成“停歇段 + 贴边段”。
 */
function buildChildTimeline(
  edge: EdgeF,
  parent: NodeTimeline,
  thetaChild0: Fraction,
): { timeline: NodeTimeline; visits: EdgeVisit[]; breakpoints: EdgeBreakpoint[] } {
  const segments: TimelineSegment[] = [];
  const visits: EdgeVisit[] = [];
  const breakpoints: EdgeBreakpoint[] = [];
  let theta = thetaChild0;

  for (const ps of parent.segments) {
    const dParent = ps.theta0
      .add(ps.slope.mul(ps.t1.sub(ps.t0)))
      .sub(ps.theta0);
    const s = signOf(dParent);

    if (s === 0) {
      visits.push({ edgeId: edge.id, t0: ps.t0, t1: ps.t1, parentDelta: dParent, direction: 0, outcome: 'no-motion' });
      segments.push({ t0: ps.t0, t1: ps.t1, theta0: theta, slope: Fraction.ZERO });
      continue;
    }

    // 子角不动时 dq = −a·dθ父；按父角行程长度 D 计，q 的变化率为 w = −a·s
    const w = edge.a.neg().mul(Fraction.of(s));
    const D = dParent.mul(Fraction.of(s)); // 恒正
    // 段首游隙由当前父子角精确反推，避免跨分段累积误差
    const thetaParentStart = ps.theta0;
    let q = theta.sub(edge.a.mul(thetaParentStart)).sub(edge.b);
    const wSign = signOf(w);
    // 抵达边界前还能吸收的父行程 u
    let u: Fraction;
    let side: ContactSide;
    if (wSign > 0) {
      u = edge.g.sub(q).div(w); // 奔 +g
      side = 'upper';
    } else {
      u = q.add(edge.g).div(w.neg()); // 奔 −g
      side = 'lower';
    }

    if (u.isZero()) {
      // 段首已贴目标侧（g=0 时必然如此）：全程贴边，不产生零长度停歇段，也不计拐点
      const childSlope = edge.a.mul(ps.slope);
      segments.push({ t0: ps.t0, t1: ps.t1, theta0: theta, slope: childSlope });
      theta = theta.add(childSlope.mul(ps.t1.sub(ps.t0)));
      visits.push({
        edgeId: edge.id, t0: ps.t0, t1: ps.t1, parentDelta: dParent, direction: s,
        outcome: 'split', switchTime: ps.t0, switchSide: side,
      });
      continue;
    }

    if (u.sub(D).isNegative() === false) {
      // 全程停歇（含恰好到边：u === D，末端接触但子角全程未动）
      const outcome: EdgeOutcome = u.eq(D) ? 'touch-at-end' : 'dormant';
      visits.push({
        edgeId: edge.id, t0: ps.t0, t1: ps.t1, parentDelta: dParent, direction: s,
        outcome, ...(u.eq(D) ? { switchTime: ps.t1, switchSide: side } : {}),
      });
      if (u.eq(D)) breakpoints.push({ edgeId: edge.id, t: ps.t1, side });
      segments.push({ t0: ps.t0, t1: ps.t1, theta0: theta, slope: Fraction.ZERO });
      continue;
    }

    // 越界：在 λ = u/D 处拆分
    const lambda = u.div(D);
    const tStar = ps.t0.add(lambda.mul(ps.t1.sub(ps.t0)));
    segments.push({ t0: ps.t0, t1: tStar, theta0: theta, slope: Fraction.ZERO });
    // 贴边段：θ子 = aθ父 + b ± g，故子斜率 = a·父斜率
    const childSlope = edge.a.mul(ps.slope);
    segments.push({ t0: tStar, t1: ps.t1, theta0: theta, slope: childSlope });
    theta = theta.add(childSlope.mul(ps.t1.sub(tStar)));
    visits.push({
      edgeId: edge.id, t0: ps.t0, t1: ps.t1, parentDelta: dParent, direction: s,
      outcome: 'split', switchTime: tStar, switchSide: side,
    });
    breakpoints.push({ edgeId: edge.id, t: tStar, side });
  }

  return {
    timeline: { nodeId: edge.childId, segments },
    visits,
    breakpoints,
  };
}

/** 稳定指纹：结构 + 初接触状态 + 指令历史任一改动都会改变它，旧重演快照据此识别。 */
export function backlashFingerprint(
  tree: BacklashTree,
  initial: BacklashInitialState,
  commands: BacklashCommand[],
): string {
  return JSON.stringify({ v: 1, tree, initial, commands });
}

/**
 * 从初接触状态完整演算整条历史。
 * 前置：结构、历史、初态均已通过各自校验。
 */
export function runBacklash(
  tree: BacklashTree,
  initial: BacklashInitialState,
  history: BacklashCommandHistory,
): BacklashTrace {
  const compiled = compileBacklashTree(tree);
  if (!compiled.ok) throw new Error('齿隙树非法：' + compiled.issues.map((i) => i.message).join('；'));
  const histIssues = validateCommands(history.commands);
  if (histIssues.length > 0) throw new Error('驱动历史非法：' + histIssues.map((i) => i.message).join('；'));
  const init = validateInitialState(compiled.compiled, initial, history.commands);
  if (!init.ok) throw new Error('初接触状态非法：' + init.issues.map((i) => i.message).join('；'));
  return buildTrace(compiled.compiled, init.angles, history.commands, tree, initial);
}

function buildTrace(
  compiled: CompiledTree,
  initialAngles: Map<string, Fraction>,
  commands: BacklashCommand[],
  tree: BacklashTree,
  initial: BacklashInitialState,
): BacklashTrace {
  // 根时间线：指令节点间线性变化；只有一个节点时退化为单点静止段
  const rootSegments: TimelineSegment[] = [];
  const cmdTimes: Fraction[] = commands.map((c) => Fraction.parse(c.t));
  const cmdAngles: Fraction[] = commands.map((c) => Fraction.parse(c.angle));
  if (commands.length === 1) {
    rootSegments.push({ t0: cmdTimes[0]!, t1: cmdTimes[0]!, theta0: cmdAngles[0]!, slope: Fraction.ZERO });
  }
  for (let i = 0; i < commands.length - 1; i++) {
    const t0 = cmdTimes[i]!;
    const t1 = cmdTimes[i + 1]!;
    const p0 = cmdAngles[i]!;
    const p1 = cmdAngles[i + 1]!;
    const slope = p1.sub(p0).div(t1.sub(t0));
    rootSegments.push({ t0, t1, theta0: p0, slope });
  }
  const timelines: Record<string, NodeTimeline> = {
    [compiled.rootId]: { nodeId: compiled.rootId, segments: rootSegments },
  };

  const accessLog: EdgeVisit[] = [];
  const edgeBreakpoints: EdgeBreakpoint[] = [];
  for (const id of compiled.order) {
    if (id === compiled.rootId) continue;
    const edge = compiled.childEdge.get(id)!;
    const parentTl = timelines[edge.parentId]!;
    const built = buildChildTimeline(edge, parentTl, initialAngles.get(id)!);
    timelines[id] = built.timeline;
    accessLog.push(...built.visits);
    edgeBreakpoints.push(...built.breakpoints);
  }

  // 全局事件时间：指令节点 ∪ 全部贴边拐点，精确去重、排序
  const timeSet: Fraction[] = [];
  const pushTime = (t: Fraction) => {
    if (!timeSet.some((x) => x.eq(t))) timeSet.push(t);
  };
  cmdTimes.forEach(pushTime);
  edgeBreakpoints.forEach((bp) => pushTime(bp.t));
  timeSet.sort((x, y) => (x.sub(y).isNegative() ? -1 : x.eq(y) ? 0 : 1));

  const cmdTimeSet = new Set(cmdTimes.map((t) => t.toString()));
  const events: BacklashEvent[] = timeSet.map((t, index) => {
    const angles: Record<string, Fraction> = {};
    for (const id of compiled.nodeIds) angles[id] = sampleTimeline(timelines[id]!, t);
    const edgeStates: BacklashEvent['edgeStates'] = {};
    for (const e of compiled.edges) {
      const tp = angles[e.parentId]!;
      const tc = angles[e.childId]!;
      const q = tc.sub(e.a.mul(tp)).sub(e.b);
      edgeStates[e.id] = { q, contact: contactOf(q, e.g) };
    }
    const kind: BacklashEvent['kind'] =
      index === 0 ? 'start' : cmdTimeSet.has(t.toString()) ? 'command' : 'breakpoint';
    return { index, t, kind, angles, edgeStates };
  });

  return {
    fingerprint: backlashFingerprint(tree, initial, commands),
    tree,
    initial,
    commands,
    events,
    timelines,
    edgeBreakpoints,
    accessLog,
    cost: {
      edgeVisits: accessLog.length,
      breakpoints: edgeBreakpoints.length,
      commandSegments: Math.max(0, commands.length - 1),
    },
  };
}

// ---------------------------------------------------------------------------
// 完整记忆审计：从初接触状态重新演算并逐项核对，
// 不只检查每帧 |q| 合格，而是核对整个分段仿射过程（停歇/贴边/连续/单调）。
// ---------------------------------------------------------------------------

export interface AuditError {
  edgeId?: string;
  nodeId?: string;
  message: string;
}

export function auditTrace(trace: BacklashTrace): AuditError[] {
  const errors: AuditError[] = [];
  const compiled = compileBacklashTree(trace.tree);
  if (!compiled.ok) return compiled.issues.map((i) => ({ message: i.message }));
  const c = compiled.compiled;

  // 1. 独立重演，事件必须逐一吻合
  const initCheck = validateInitialState(c, trace.initial, trace.commands);
  if (!initCheck.ok) return initCheck.issues.map((i) => ({ message: i.message }));
  let rebuilt: BacklashTrace;
  try {
    rebuilt = buildTrace(c, initCheck.angles, trace.commands, trace.tree, trace.initial);
  } catch (e) {
    return [{ message: '重演失败：' + (e as Error).message }];
  }
  if (rebuilt.events.length !== trace.events.length) {
    errors.push({ message: `事件数不符：存储 ${trace.events.length}，重演 ${rebuilt.events.length}` });
  }
  const n = Math.min(rebuilt.events.length, trace.events.length);
  for (let i = 0; i < n; i++) {
    const got = trace.events[i]!;
    const exp = rebuilt.events[i]!;
    if (!got.t.eq(exp.t)) errors.push({ message: `事件 ${i} 时刻不符：存储 ${got.t.toString()}，重演 ${exp.t.toString()}` });
    for (const id of c.nodeIds) {
      const a = got.angles[id];
      const b = exp.angles[id];
      if (!a || !b || !a.eq(b)) {
        errors.push({ nodeId: id, message: `事件 ${i} 成员 ${id} 角不符：存储 ${a?.toString() ?? '缺失'}，重演 ${b?.toString() ?? '缺失'}` });
      }
    }
    for (const e of c.edges) {
      const gs = got.edgeStates[e.id];
      const es = exp.edgeStates[e.id];
      if (!gs || !es) continue;
      if (!gs.q.eq(es.q) || gs.contact !== es.contact) {
        errors.push({ edgeId: e.id, message: `事件 ${i} 连接 ${e.id} 游隙/接触侧不符：存储 q=${gs.q.toString()}/${gs.contact}，重演 q=${es.q.toString()}/${es.contact}` });
      }
    }
  }

  // 2. 界内不跟随、越界才贴边：逐段核对每条边
  for (const e of c.edges) {
    const childTl = trace.timelines[e.childId]!;
    const parentTl = trace.timelines[e.parentId]!;
    for (const seg of childTl.segments) {
      const mid = seg.t0.add(seg.t1.sub(seg.t0).div(Fraction.of(2)));
      const tpMid = sampleTimeline(parentTl, mid);
      const tcMid = sampleTimeline(childTl, mid);
      const qMid = tcMid.sub(e.a.mul(tpMid)).sub(e.b);
      if (e.g.sub(qMid).isNegative() || qMid.sub(e.g.neg()).isNegative()) {
        errors.push({ edgeId: e.id, message: `连接 ${e.id} 段内越界：q=${qMid.toString()} 超出 [${e.g.neg().toString()}, ${e.g.toString()}]` });
      }
      if (seg.slope.isZero()) {
        // 停歇段：子角不动，游隙必须严格在界内（端点恰好贴边除外）
        if (!qMid.eq(e.g) && !qMid.eq(e.g.neg())) {
          const tc0 = sampleTimeline(childTl, seg.t0);
          const tc1 = sampleTimeline(childTl, seg.t1);
          if (!tc0.eq(tc1)) errors.push({ edgeId: e.id, message: `连接 ${e.id} 停歇段子角发生移动 ${tc0.toString()}→${tc1.toString()}` });
        }
      } else {
        // 贴边段：q 必须恒为 +g 或 −g（首、中、尾三点）
        for (const t of [seg.t0, mid, seg.t1]) {
          const tp = sampleTimeline(parentTl, t);
          const tc = sampleTimeline(childTl, t);
          const q = tc.sub(e.a.mul(tp)).sub(e.b);
          if (!q.eq(e.g) && !q.eq(e.g.neg())) {
            errors.push({ edgeId: e.id, message: `连接 ${e.id} 贴边段在 t=${t.toString()} 未贴边：q=${q.toString()}` });
          }
        }
      }
    }
  }

  // 3. 时间线在拐点处连续
  for (const id of c.nodeIds) {
    const segs = trace.timelines[id]!.segments;
    for (let i = 0; i < segs.length - 1; i++) {
      const left = segs[i]!;
      const right = segs[i + 1]!;
      if (!left.t1.eq(right.t0)) errors.push({ nodeId: id, message: `成员 ${id} 时间线分段不连续（时间缝隙）` });
      const joinL = left.theta0.add(left.slope.mul(left.t1.sub(left.t0)));
      if (!joinL.eq(right.theta0)) {
        errors.push({ nodeId: id, message: `成员 ${id} 拐点 t=${right.t0.toString()} 处角不连续：${joinL.toString()} ≠ ${right.theta0.toString()}` });
      }
    }
  }

  // 4. 每个单调驱动段内，每个成员只许单调或停歇（不许段内反向）
  const cmdT = trace.commands.map((c2) => Fraction.parse(c2.t));
  for (let k = 0; k < cmdT.length - 1; k++) {
    const t0 = cmdT[k]!;
    const t1 = cmdT[k + 1]!;
    for (const id of c.nodeIds) {
      const pts = trace.events
        .filter((ev) => !ev.t.sub(t0).isNegative() && !t1.sub(ev.t).isNegative())
        .map((ev) => ev.angles[id]!);
      let dir: 1 | -1 | 0 = 0;
      for (let i = 0; i < pts.length - 1; i++) {
        const d = signOf(pts[i + 1]!.sub(pts[i]!));
        if (d === 0) continue;
        if (dir === 0) dir = d;
        else if (dir !== d) {
          errors.push({ nodeId: id, message: `成员 ${id} 在单调驱动段 [${t0.toString()}, ${t1.toString()}] 内出现反向，违反“单调或停歇”` });
          break;
        }
      }
    }
  }

  // 5. 根角在指令节点精确等于原指令
  for (let i = 0; i < trace.commands.length; i++) {
    const want = Fraction.parse(trace.commands[i]!.angle);
    const got = trace.events.find((ev) => ev.t.eq(cmdT[i]!))?.angles[c.rootId];
    if (!got || !got.eq(want)) {
      errors.push({ nodeId: c.rootId, message: `根在指令时刻 ${cmdT[i]!.toString()} 的角 ${got?.toString() ?? '缺失'} ≠ 指令角 ${want.toString()}` });
    }
  }
  return errors;
}

// ---------------------------------------------------------------------------
// 编辑影响范围：返回最早发生差异的指令下标（前段编辑后重算范围依据）
// ---------------------------------------------------------------------------

export function firstChangedCommandIndex(
  prev: BacklashCommand[],
  next: BacklashCommand[],
): number {
  const n = Math.min(prev.length, next.length);
  for (let i = 0; i < n; i++) {
    const p = prev[i]!;
    const q2 = next[i]!;
    if (p.t !== q2.t || p.angle !== q2.angle) return i;
  }
  return prev.length === next.length ? -1 : n;
}

// ---------------------------------------------------------------------------
// 序列化 / 重读（旧重演晚到、指纹不符、g 变更、非法初态均在此被查出）
// ---------------------------------------------------------------------------

export interface BacklashTraceDto {
  format: 'backlash-trace/v1';
  fingerprint: string;
  tree: BacklashTree;
  initial: BacklashInitialState;
  commands: BacklashCommand[];
  events: Array<{
    index: number;
    t: string;
    kind: BacklashEvent['kind'];
    angles: Record<string, string>;
    edgeStates: Record<string, { q: string; contact: ContactSide }>;
  }>;
  edgeBreakpoints: Array<{ edgeId: string; t: string; side: ContactSide }>;
  accessLog: Array<{
    edgeId: string;
    t0: string;
    t1: string;
    parentDelta: string;
    direction: 1 | -1 | 0;
    outcome: EdgeOutcome;
    switchTime?: string;
    switchSide?: ContactSide;
  }>;
  cost: BacklashTrace['cost'];
}

export function backlashTraceToDto(trace: BacklashTrace): BacklashTraceDto {
  return {
    format: 'backlash-trace/v1',
    fingerprint: trace.fingerprint,
    tree: trace.tree,
    initial: trace.initial,
    commands: trace.commands,
    events: trace.events.map((ev) => ({
      index: ev.index,
      t: ev.t.toString(),
      kind: ev.kind,
      angles: Object.fromEntries(Object.entries(ev.angles).map(([k, v]) => [k, v.toString()])),
      edgeStates: Object.fromEntries(
        Object.entries(ev.edgeStates).map(([k, v]) => [k, { q: v.q.toString(), contact: v.contact }]),
      ),
    })),
    edgeBreakpoints: trace.edgeBreakpoints.map((bp) => ({ edgeId: bp.edgeId, t: bp.t.toString(), side: bp.side })),
    accessLog: trace.accessLog.map((v) => ({
      edgeId: v.edgeId,
      t0: v.t0.toString(),
      t1: v.t1.toString(),
      parentDelta: v.parentDelta.toString(),
      direction: v.direction,
      outcome: v.outcome,
      ...(v.switchTime ? { switchTime: v.switchTime.toString(), switchSide: v.switchSide } : {}),
    })),
    cost: trace.cost,
  };
}

/** 轻量形态校验，有理内容由编译/重演环节精确验。 */
export function validateBacklashShape(input: unknown): { ok: true } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (typeof input !== 'object' || input === null) return { ok: false, errors: ['根节点不是对象'] };
  const o = input as Record<string, unknown>;
  const tree = o.tree as Record<string, unknown> | undefined;
  if (!tree || !Array.isArray(tree.nodes) || !Array.isArray(tree.edges) || typeof tree.rootId !== 'string') {
    errors.push('tree 缺少 rootId / nodes / edges');
  } else {
    const ids = new Set<string>();
    for (const n of tree.nodes as unknown[]) {
      const no = n as Record<string, unknown>;
      if (typeof no.id !== 'string' || typeof no.label !== 'string') errors.push('存在缺少 id/label 的成员');
      else ids.add(no.id);
    }
    for (const e of tree.edges as unknown[]) {
      const eo = e as Record<string, unknown>;
      if (typeof eo.id !== 'string' || typeof eo.parentId !== 'string' || typeof eo.childId !== 'string') {
        errors.push('存在缺少 id/端点的连接');
      }
      for (const f of ['a', 'b', 'g'] as const) {
        if (typeof eo[f] !== 'string') errors.push(`连接 ${String(eo.id)} 的 ${f} 必须是有理数字符串`);
      }
    }
  }
  if (!o.initial || typeof o.initial !== 'object') errors.push('缺少 initial 初接触状态');
  if (!Array.isArray(o.commands)) errors.push('缺少 commands 指令历史');
  else {
    for (const c of o.commands as unknown[]) {
      const co = c as Record<string, unknown>;
      if (typeof co.id !== 'string' || typeof co.t !== 'string' || typeof co.angle !== 'string') {
        errors.push('存在缺少 id/t/angle 的指令节点');
      }
    }
  }
  if (!Array.isArray(o.events)) errors.push('缺少 events 事件表');
  return errors.length ? { ok: false, errors } : { ok: true };
}

export function reviveBacklashTrace(
  dto: unknown,
): { ok: true; trace: BacklashTrace } | { ok: false; errors: string[] } {
  const shape = validateBacklashShape(dto);
  if (!shape.ok) return { ok: false, errors: shape.errors };
  const d = dto as BacklashTraceDto;
  if (d.format !== 'backlash-trace/v1') return { ok: false, errors: ['齿隙快照格式标识不符'] };

  const compiled = compileBacklashTree(d.tree);
  if (!compiled.ok) return { ok: false, errors: compiled.issues.map((i) => i.message) };
  const histIssues = validateCommands(d.commands);
  if (histIssues.length) return { ok: false, errors: histIssues.map((i) => i.message) };
  const init = validateInitialState(compiled.compiled, d.initial, d.commands);
  if (!init.ok) return { ok: false, errors: init.issues.map((i) => i.message) };

  // 指纹核对：结构、初接触状态、指令历史任一变化（含撤销 g、g=0 调整、早期指令编辑）都使旧快照失效
  const fp = backlashFingerprint(d.tree, d.initial, d.commands);
  if (fp !== d.fingerprint) {
    return { ok: false, errors: ['快照指纹与当前结构/初态/历史不符，旧重演结果作废，需要重新演算'] };
  }

  // 从初接触状态完整重新演算
  const rebuilt = buildTrace(compiled.compiled, init.angles, d.commands, d.tree, d.initial);
  const errors: string[] = [];
  if (rebuilt.events.length !== d.events.length) {
    errors.push(`事件数不符：快照 ${d.events.length}，重演 ${rebuilt.events.length}`);
  }
  const n = Math.min(rebuilt.events.length, d.events.length);
  for (let i = 0; i < n; i++) {
    const stored = d.events[i]!;
    const exp = rebuilt.events[i]!;
    if (stored.t !== exp.t.toString()) errors.push(`事件 ${i} 时刻不符：快照 ${stored.t}，重演 ${exp.t.toString()}`);
    if (stored.kind !== exp.kind) errors.push(`事件 ${i} 类型不符：快照 ${stored.kind}，重演 ${exp.kind}`);
    for (const id of compiled.compiled.nodeIds) {
      const sa = stored.angles[id];
      if (sa === undefined || Fraction.parse(sa).eq(exp.angles[id]!) === false) {
        errors.push(`事件 ${i} 成员 ${id} 角不符：快照 ${sa ?? '缺失'}，重演 ${exp.angles[id]!.toString()}`);
      }
    }
    for (const e of compiled.compiled.edges) {
      const se = stored.edgeStates[e.id];
      const ee = exp.edgeStates[e.id]!;
      if (!se || se.q !== ee.q.toString() || se.contact !== ee.contact) {
        errors.push(`事件 ${i} 连接 ${e.id} 游隙状态不符：快照 ${se ? `${se.q}/${se.contact}` : '缺失'}，重演 ${ee.q.toString()}/${ee.contact}`);
      }
    }
  }
  if (errors.length) return { ok: false, errors };

  // 再跑完整记忆审计（停歇/贴边/连续/单调），杜绝“每帧 |q| 合格但过程错误”
  const audit = auditTrace(rebuilt);
  if (audit.length) return { ok: false, errors: audit.map((x) => x.message) };
  return { ok: true, trace: rebuilt };
}
