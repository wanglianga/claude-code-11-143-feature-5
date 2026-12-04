/**
 * 齿隙模式的草稿编辑操作：全部是返回新对象的纯函数。
 * 结构（树）、初接触状态、指令历史三类数据分别编辑，互不隐式联动；
 * 删除成员时级联清理以它为端点的连接，并在它是根时清空根标记（交校验报错）。
 */
import { Fraction } from '../engine/fraction';
import { makeBacklashEdge, makeBacklashNode, makeCommand } from '../engine/backlashPresets';
import type {
  BacklashCommandHistory,
  BacklashEdge,
  BacklashInitialState,
  BacklashNode,
  BacklashTree,
} from '../engine/backlash';

function cloneTree(tree: BacklashTree): BacklashTree {
  return JSON.parse(JSON.stringify(tree)) as BacklashTree;
}

// ---- 结构 ----

export function addBacklashNode(tree: BacklashTree, label: string): BacklashTree {
  const next = cloneTree(tree);
  const n = next.nodes.length;
  const node = makeBacklashNode(label || `成员${n + 1}`, 120 + (n % 4) * 180, 140 + Math.floor(n / 4) * 160);
  next.nodes.push(node);
  return next;
}

export function updateBacklashNode(
  tree: BacklashTree,
  id: string,
  patch: Partial<Pick<BacklashNode, 'label' | 'x' | 'y'>>,
): BacklashTree {
  const next = cloneTree(tree);
  const node = next.nodes.find((x) => x.id === id);
  if (!node) return next;
  Object.assign(node, patch);
  return next;
}

export function removeBacklashNode(tree: BacklashTree, id: string): BacklashTree {
  const next = cloneTree(tree);
  next.nodes = next.nodes.filter((n) => n.id !== id);
  next.edges = next.edges.filter((e) => e.parentId !== id && e.childId !== id);
  if (next.rootId === id) next.rootId = next.nodes[0]?.id ?? '';
  return next;
}

export function setBacklashRoot(tree: BacklashTree, rootId: string): BacklashTree {
  const next = cloneTree(tree);
  next.rootId = rootId;
  return next;
}

export function addBacklashEdge(
  tree: BacklashTree,
  parentId: string,
  childId: string,
  a: string,
  b: string,
  g: string,
): BacklashTree {
  const next = cloneTree(tree);
  next.edges.push(makeBacklashEdge(parentId, childId, a, b, g));
  return next;
}

export function updateBacklashEdge(
  tree: BacklashTree,
  id: string,
  patch: Partial<Pick<BacklashEdge, 'a' | 'b' | 'g' | 'parentId' | 'childId'>>,
): BacklashTree {
  const next = cloneTree(tree);
  const edge = next.edges.find((x) => x.id === id);
  if (!edge) return next;
  Object.assign(edge, patch);
  return next;
}

export function removeBacklashEdge(tree: BacklashTree, id: string): BacklashTree {
  const next = cloneTree(tree);
  next.edges = next.edges.filter((e) => e.id !== id);
  return next;
}

// ---- 初接触状态 ----

export function setInitialAngle(initial: BacklashInitialState, nodeId: string, value: string): BacklashInitialState {
  return { angles: { ...initial.angles, [nodeId]: value } };
}

// ---- 指令历史 ----

export function addCommand(history: BacklashCommandHistory, t: string, angle: string): BacklashCommandHistory {
  const commands = [...history.commands, makeCommand(t, angle)];
  // 仅整理数组顺序；严格递增与有理合法性仍由引擎精确校验，非法输入保持原样并报错
  commands.sort((x, y) => {
    try {
      const d = Fraction.parse(x.t).sub(Fraction.parse(y.t));
      return d.isNegative() ? -1 : d.isZero() ? 0 : 1;
    } catch {
      return 0;
    }
  });
  return { commands };
}

export function updateCommand(
  history: BacklashCommandHistory,
  id: string,
  patch: Partial<{ t: string; angle: string }>,
): BacklashCommandHistory {
  return {
    commands: history.commands.map((c) => (c.id === id ? { ...c, ...patch } : c)),
  };
}

export function removeCommand(history: BacklashCommandHistory, id: string): BacklashCommandHistory {
  return { commands: history.commands.filter((c) => c.id !== id) };
}
