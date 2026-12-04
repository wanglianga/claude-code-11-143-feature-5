/**
 * 约束求解器（精确有理数，全程无浮点）。
 *
 * 思路（题目允许的两条路线之一：生成森林 + 非树边核定）：
 *  1. 以关系为无向边求连通分量，并取 BFS 生成森林；
 *  2. 沿树边把每轮表达为根变量的仿射形式  θ_w = k_w θ_r + q_w（q 含相位常数），
 *     角速同理  v_w = k_w v_r；
 *  3. 非树边（回边）代回原关系做闭环核定：α θ_r = -β
 *     - α ≠ 0：根的初相被固定、角速被压成 0（闭环锁死）；
 *     - α = 0 且 β ≠ 0：完全无解；
 *  4. 驱动按 k_w、q_w 折算到根，多个驱动必须逐分量精确相等（初相、角速都查），
 *     再与闭环固定值核对；冲突一律整次保留，不允许打滑；
 *  5. 既无驱动也未被闭环固定的分量，列为自由量，要求补初值与角速后才能启动。
 *
 * 相等判断全部使用 Fraction.eq，不存在浮点容差。
 */
import { Fraction } from './fraction';
import type {
  Drive,
  FreeVariable,
  Project,
  Relation,
  SolverConflict,
  SolverResult,
  SourceEdge,
  Wheel,
  WheelMotion,
} from './types';

interface AdjEntry {
  relation: Relation;
  /** 邻接项所在的一端，neighbor 是另一端。 */
  neighborId: string;
  /** 关系定义方向上的系数 c：θ_bId = c θ_aId + b。 */
  c: Fraction;
  phase: Fraction;
}

interface NodeExpr {
  /** θ_w = k θ_root + q */
  k: Fraction;
  q: Fraction;
  parent: string | null;
  parentEdge: SourceEdge | null;
  /** 从根到该节点的树边路径（SourceEdge 顺序可直接展示）。 */
  rootPath: SourceEdge[];
  visited: boolean;
}

export function solveProject(project: Project): SolverResult {
  const conflicts: SolverConflict[] = [];
  const wheelMap = new Map<string, Wheel>();
  for (const w of project.wheels) wheelMap.set(w.id, w);

  // ---- 结构校验：齿数、端点、有理数字符串 ----
  const validRelations: Relation[] = [];
  for (const r of project.relations) {
    const bad = validateRelation(r, wheelMap);
    if (bad) {
      conflicts.push(bad);
      continue;
    }
    validRelations.push(r);
  }
  const validDrives: Drive[] = [];
  for (const d of project.drives) {
    const bad = validateDrive(d, wheelMap);
    if (bad) {
      conflicts.push(bad);
      continue;
    }
    validDrives.push(d);
  }

  // ---- 无向邻接表（每条关系两个方向各算一次系数） ----
  const adj = new Map<string, AdjEntry[]>();
  for (const w of project.wheels) adj.set(w.id, []);
  for (const r of validRelations) {
    const wheelA = wheelMap.get(r.aId)!;
    const wheelB = wheelMap.get(r.bId)!;
    const { c, phase } = relationCoefficients(r, wheelA, wheelB);
    adj.get(r.aId)!.push({ relation: r, neighborId: r.bId, c, phase });
    // 反方向：θ_A = (1/c) θ_B - b/c
    adj.get(r.bId)!.push({
      relation: r,
      neighborId: r.aId,
      c: c.inv(),
      phase: phase.div(c).neg(),
    });
  }

  const motions: Record<string, WheelMotion> = {};
  const freeVariables: FreeVariable[] = [];
  const components: string[][] = [];
  const forestRelationIds: string[] = [];
  const backRelationIds: string[] = [];
  const lockedComponentRoots: string[] = [];

  // ---- 逐连通分量处理（含孤轮） ----
  const seen = new Set<string>();
  for (const root of project.wheels) {
    if (seen.has(root.id)) continue;

    // BFS 生成森林
    const expr = new Map<string, NodeExpr>();
    const queue: string[] = [root.id];
    const component: string[] = [];
    seen.add(root.id);
    expr.set(root.id, {
      k: Fraction.ONE,
      q: Fraction.ZERO,
      parent: null,
      parentEdge: null,
      rootPath: [],
      visited: true,
    });

    while (queue.length > 0) {
      const cur = queue.shift()!;
      component.push(cur);
      const curExpr = expr.get(cur)!;
      for (const edge of adj.get(cur) ?? []) {
        if (seen.has(edge.neighborId)) continue;
        seen.add(edge.neighborId);
        const edgeSource: SourceEdge = {
          relationId: edge.relation.id,
          fromId: cur,
          toId: edge.neighborId,
          kind: edge.relation.kind,
        };
        // θ_neighbor = c θ_cur + phase = c(k θ_r + q) + phase
        expr.set(edge.neighborId, {
          k: edge.c.mul(curExpr.k),
          q: edge.c.mul(curExpr.q).add(edge.phase),
          parent: cur,
          parentEdge: edgeSource,
          rootPath: [...curExpr.rootPath, edgeSource],
          visited: true,
        });
        forestRelationIds.push(edge.relation.id);
        queue.push(edge.neighborId);
      }
    }
    components.push(component);

    // 收集分量内的回边（两端都已在本分量、且不是树边）
    const treeEdgeKeys = new Set<string>();
    for (const [id, e] of expr) {
      if (e.parentEdge) treeEdgeKeys.add(e.parentEdge.relationId + '@' + id);
    }
    const backEdges: AdjEntry[] = [];
    const handledRelation = new Set<string>();
    for (const id of component) {
      for (const edge of adj.get(id) ?? []) {
        if (!expr.has(edge.neighborId)) continue;
        if (handledRelation.has(edge.relation.id)) continue;
        const childId =
          expr.get(edge.neighborId)!.parent === id ? edge.neighborId : null;
        const isTree = childId !== null && treeEdgeKeys.has(edge.relation.id + '@' + childId);
        if (isTree) {
          handledRelation.add(edge.relation.id);
          continue;
        }
        // 只取关系定义方向（aId -> bId）那一份做核定，避免重复
        if (edge.relation.aId !== id) continue;
        handledRelation.add(edge.relation.id);
        backEdges.push(edge);
        backRelationIds.push(edge.relation.id);
      }
    }

    // ---- 回边核定：α θ_r = -β，其中 α = k_B - c k_A，β = q_B - c q_A - b ----
    interface BackEquation {
      edge: AdjEntry;
      alpha: Fraction;
      beta: Fraction;
      cycle: SourceEdge[];
    }
    const equations: BackEquation[] = [];
    for (const edge of backEdges) {
      const eA = expr.get(edge.relation.aId)!;
      const eB = expr.get(edge.relation.bId)!;
      const alpha = eB.k.sub(edge.c.mul(eA.k));
      const beta = eB.q.sub(edge.c.mul(eA.q)).sub(edge.phase);
      equations.push({ edge, alpha, beta, cycle: buildCycle(edge.relation, eA, eB) });
    }

    /** 闭环对根的固定结果：null 表示未被固定。 */
    let fixedRoot: { phase: Fraction; velocity: Fraction; byEquation: BackEquation } | null =
      null;
    for (const eq of equations) {
      if (!eq.alpha.isZero()) {
        const candidate = eq.beta.div(eq.alpha).neg(); // P_r = -β/α
        if (fixedRoot === null) {
          fixedRoot = { phase: candidate, velocity: Fraction.ZERO, byEquation: eq };
        } else if (!fixedRoot.phase.eq(candidate) || !fixedRoot.velocity.isZero()) {
          conflicts.push({
            subjectId: eq.edge.relation.id,
            subjectType: 'relation',
            message: `闭环约束互相冲突：该回边要求根轮 ${root.label}（${root.id}）初相为 ${candidate.toString()}，但另一回边已固定为 ${fixedRoot.phase.toString()}`,
            cycle: eq.cycle,
          });
        }
      } else if (!eq.beta.isZero()) {
        // α = 0 而 β ≠ 0：恒假式，完全无解
        conflicts.push({
          subjectId: eq.edge.relation.id,
          subjectType: 'relation',
          message: `闭环不相容：回边关系 ${eq.edge.relation.id} 消去根变量后剩余常数矛盾 ${eq.beta.toString()} ≠ 0，任何角度都无法同时满足`,
          cycle: eq.cycle,
        });
      }
    }
    // 已有固定值后，再用固定值核对全部回边（含 α=0 的冗余边）
    if (fixedRoot) {
      for (const eq of equations) {
        const residualPhase = eq.alpha.mul(fixedRoot.phase).add(eq.beta);
        const residualVelocity = eq.alpha.mul(fixedRoot.velocity);
        if (!residualPhase.isZero() || !residualVelocity.isZero()) {
          if (!conflicts.some((c) => c.subjectId === eq.edge.relation.id)) {
            conflicts.push({
              subjectId: eq.edge.relation.id,
              subjectType: 'relation',
              message: `闭环核定失败：回边 ${eq.edge.relation.id} 在根轮固定值处残差（相位 ${residualPhase.toString()}，角速 ${residualVelocity.toString()}）非零`,
              cycle: eq.cycle,
            });
          }
        }
      }
    }

    // ---- 驱动折算到根：P_r = (p_d - q_w)/k_w，V_r = v_d/k_w ----
    if (fixedRoot) lockedComponentRoots.push(root.id);
    interface DriveRoot {
      drive: Drive;
      rootPhase: Fraction;
      rootVelocity: Fraction;
    }
    const driveRoots: DriveRoot[] = [];
    for (const d of validDrives) {
      if (!component.includes(d.wheelId)) continue;
      const e = expr.get(d.wheelId)!;
      const p = Fraction.parse(d.initialPhase);
      const v = Fraction.parse(d.velocity);
      driveRoots.push({
        drive: d,
        rootPhase: p.sub(e.q).div(e.k),
        rootVelocity: v.div(e.k),
      });
    }
    let drivenRoot: { phase: Fraction; velocity: Fraction; driveId: string } | null = null;
    for (const dr of driveRoots) {
      if (drivenRoot === null) {
        drivenRoot = { phase: dr.rootPhase, velocity: dr.rootVelocity, driveId: dr.drive.id };
      } else {
        if (!dr.rootVelocity.eq(drivenRoot.velocity)) {
          conflicts.push({
            subjectId: dr.drive.id,
            subjectType: 'drive',
            message: `同分量驱动角速冲突：驱动 ${dr.drive.id} 折算根角速为 ${dr.rootVelocity.toString()} 圈/秒，与驱动 ${drivenRoot.driveId} 的 ${drivenRoot.velocity.toString()} 不等`,
          });
        }
        if (!dr.rootPhase.eq(drivenRoot.phase)) {
          conflicts.push({
            subjectId: dr.drive.id,
            subjectType: 'drive',
            message: `驱动同速不同相：驱动 ${dr.drive.id} 与 ${drivenRoot.driveId} 角速相容，但初相分别要求根轮为 ${dr.rootPhase.toString()} 与 ${drivenRoot.phase.toString()}`,
          });
        }
      }
    }

    // ---- 驱动 vs 闭环固定值 ----
    if (fixedRoot && drivenRoot) {
      if (!drivenRoot.velocity.eq(fixedRoot.velocity)) {
        conflicts.push({
          subjectId: drivenRoot.driveId,
          subjectType: 'drive',
          message: `闭环已把分量锁死为静止（根角速必须为 0），驱动 ${drivenRoot.driveId} 却要求非零角速 ${drivenRoot.velocity.toString()} 圈/秒，拒绝该驱动（不允许打滑）`,
          cycle: fixedRoot.byEquation.cycle,
        });
      }
      if (!drivenRoot.phase.eq(fixedRoot.phase)) {
        conflicts.push({
          subjectId: drivenRoot.driveId,
          subjectType: 'drive',
          message: `相位矛盾而速度相容：闭环固定根初相为 ${fixedRoot.phase.toString()}，驱动 ${drivenRoot.driveId} 要求 ${drivenRoot.phase.toString()}；角速均为 0 但初相无法同时成立`,
          cycle: fixedRoot.byEquation.cycle,
        });
      }
    }

    // ---- 确定根的 (P_r, V_r)，或登记自由量 ----
    let rootPhase: Fraction | null = null;
    let rootVelocity: Fraction | null = null;
    let rootOrigin: WheelMotion['origin'] = { type: 'free' };
    if (fixedRoot) {
      rootPhase = fixedRoot.phase;
      rootVelocity = fixedRoot.velocity;
      rootOrigin = { type: 'propagated', path: fixedRoot.byEquation.cycle };
    }
    if (drivenRoot) {
      if (rootPhase === null) rootPhase = drivenRoot.phase;
      if (rootVelocity === null) rootVelocity = drivenRoot.velocity;
      rootOrigin = { type: 'drive', driveId: drivenRoot.driveId };
    }
    if (rootPhase === null || rootVelocity === null) {
      const missing: FreeVariable['missing'] = [];
      if (rootPhase === null) missing.push('initialPhase');
      if (rootVelocity === null) missing.push('velocity');
      freeVariables.push({
        componentRoot: root.id,
        wheelIds: component,
        missing,
        message:
          `分量（根轮 ${root.label}）存在未约束自由量：` +
          `${missing.includes('initialPhase') ? '缺初相 ' : ''}${missing.includes('velocity') ? '缺角速' : ''}` +
          `，请在该分量任一轮上声明驱动给出有理初值与角速后才能启动，不会默认补零`,
      });
      continue;
    }

    // ---- 逐轮输出运动与来源路径 ----
    for (const id of component) {
      const e = expr.get(id)!;
      const origin: WheelMotion['origin'] =
        id === root.id
          ? rootOrigin
          : { type: 'propagated', path: e.rootPath };
      motions[id] = {
        wheelId: id,
        initialPhase: e.k.mul(rootPhase).add(e.q),
        velocity: e.k.mul(rootVelocity),
        origin,
      };
    }
  }

  return {
    // 具备启动资格：既无冲突，也没有等待用户提供初值/角速的自由量
    ok: conflicts.length === 0 && freeVariables.length === 0,
    motions,
    conflicts,
    freeVariables,
    components,
    forestRelationIds: [...new Set(forestRelationIds)],
    backRelationIds,
    lockedComponentRoots,
  };
}

/** 关系 θ_bId = c θ_aId + b 的系数与相位。 */
export function relationCoefficients(
  r: Relation,
  wheelA: Wheel,
  wheelB: Wheel,
): { c: Fraction; phase: Fraction } {
  const phase = Fraction.parse(r.phase);
  if (r.kind === 'coaxial') {
    return { c: Fraction.ONE, phase };
  }
  const ratio = Fraction.of(BigInt(wheelA.teeth), BigInt(wheelB.teeth));
  return { c: r.kind === 'external' ? ratio.neg() : ratio, phase };
}

function validateRelation(r: Relation, wheelMap: Map<string, Wheel>): SolverConflict | null {
  if (!wheelMap.has(r.aId) || !wheelMap.has(r.bId)) {
    return conflict(r.id, 'relation', `关系 ${r.id} 引用了不存在的轮`);
  }
  if (r.aId === r.bId) {
    return conflict(r.id, 'relation', `关系 ${r.id} 的两端不能是同一个轮`);
  }
  try {
    Fraction.parse(r.phase);
  } catch {
    return conflict(r.id, 'relation', `关系 ${r.id} 的相位常数不是合法有理数: ${r.phase}`);
  }
  return null;
}

function validateDrive(d: Drive, wheelMap: Map<string, Wheel>): SolverConflict | null {
  if (!wheelMap.has(d.wheelId)) {
    return conflict(d.id, 'drive', `驱动 ${d.id} 引用了不存在的轮`);
  }
  for (const [field, value] of [
    ['初相', d.initialPhase],
    ['角速', d.velocity],
  ] as const) {
    try {
      Fraction.parse(value);
    } catch {
      return conflict(d.id, 'drive', `驱动 ${d.id} 的${field}不是合法有理数: ${value}`);
    }
  }
  return null;
}

function conflict(subjectId: string, subjectType: 'relation' | 'drive', message: string): SolverConflict {
  return { subjectId, subjectType, message };
}

/** 构造回边对应的闭环：a 沿树上行到根、根下行到 b，再加上回边本身。 */
function buildCycle(r: Relation, eA: NodeExpr, eB: NodeExpr): SourceEdge[] {
  const cycle: SourceEdge[] = [];
  // A -> root：把 rootPath 反向并翻转每条边
  for (let i = eA.rootPath.length - 1; i >= 0; i--) {
    const edge = eA.rootPath[i]!;
    cycle.push({
      relationId: edge.relationId,
      fromId: edge.toId,
      toId: edge.fromId,
      kind: edge.kind,
    });
  }
  // root -> B
  cycle.push(...eB.rootPath);
  // 回边本身 A -> B 闭合
  cycle.push({ relationId: r.id, fromId: r.aId, toId: r.bId, kind: r.kind });
  return cycle;
}
