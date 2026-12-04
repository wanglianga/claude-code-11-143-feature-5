/**
 * 齿隙模式的构造工具与演示预设。
 * 与基础模式的 presets 分开：齿隙模式只认单根有向传动树，
 * 每条连接是显式的有理 (a, b, g)，不再由齿数隐式推算传动比。
 */
import { uid } from './presets';
import type {
  BacklashCommand,
  BacklashCommandHistory,
  BacklashEdge,
  BacklashInitialState,
  BacklashNode,
  BacklashTree,
} from './backlash';

export function makeBacklashNode(label: string, x: number, y: number): BacklashNode {
  return { id: uid('bn'), label, x, y };
}

export function makeBacklashEdge(
  parentId: string,
  childId: string,
  a: string,
  b: string,
  g: string,
): BacklashEdge {
  return { id: uid('be'), parentId, childId, a, b, g };
}

export function makeCommand(t: string, angle: string): BacklashCommand {
  return { id: uid('bc'), t, angle };
}

function bn(id: string, label: string, x: number, y: number): BacklashNode {
  return { id, label, x, y };
}
function be(id: string, parentId: string, childId: string, a = '-1', b = '0', g = '1/10'): BacklashEdge {
  return { id, parentId, childId, a, b, g };
}
function bc(id: string, t: string, angle: string): BacklashCommand {
  return { id, t, angle };
}

/** 题目算例指令历史：根依次走 0.3、0.15、-0.1。 */
export function specCommands(): BacklashCommand[] {
  return [
    bc('bc0', '0', '0'),
    bc('bc1', '1', '3/10'),
    bc('bc2', '2', '3/20'),
    bc('bc3', '3', '-1/10'),
  ];
}

/**
 * 预设 1：等齿外啮合单级 a=-1、b=0、g=0.1，初始两角 0。
 * 根走 0.3、0.15、-0.1 时，子依次为 -0.2、-0.2、0。
 */
export function presetBacklashSingle(): {
  tree: BacklashTree;
  initial: BacklashInitialState;
  history: BacklashCommandHistory;
} {
  const tree: BacklashTree = {
    version: 1,
    rootId: 'bnR',
    nodes: [bn('bnR', '根轮 R', 150, 220), bn('bnW', '一轮 W', 400, 220)],
    edges: [be('be1', 'bnR', 'bnW')],
  };
  return {
    tree,
    initial: { angles: { bnR: '0', bnW: '0' } },
    history: { commands: specCommands() },
  };
}

/**
 * 预设 2：同间隙第二级。第二级由第一轮的实际输出驱动，
 * 反向指令在真正带动末轮前连穿两个独立空程。
 */
export function presetBacklashTwoLevel(): {
  tree: BacklashTree;
  initial: BacklashInitialState;
  history: BacklashCommandHistory;
} {
  const tree: BacklashTree = {
    version: 1,
    rootId: 'bnR',
    nodes: [
      bn('bnR', '根轮 R', 120, 220),
      bn('bnW', '一轮 W', 380, 220),
      bn('bnX', '末轮 X', 640, 220),
    ],
    edges: [be('be1', 'bnR', 'bnW'), be('be2', 'bnW', 'bnX')],
  };
  return {
    tree,
    initial: { angles: { bnR: '0', bnW: '0', bnX: '0' } },
    history: { commands: specCommands() },
  };
}

/** 预设 3：四级长链多次往返，用于观察逐级空程耗散与累积回差。 */
export function presetBacklashLongChain(): {
  tree: BacklashTree;
  initial: BacklashInitialState;
  history: BacklashCommandHistory;
} {
  const xs = [100, 300, 500, 700, 900];
  const labels = ['A', 'B', 'C', 'D', 'E'];
  const nodes = labels.map((l, i) => bn('bn' + l, l, xs[i]!, 220));
  const edges = labels.slice(1).map((l, i) => be(`be${i}`, 'bn' + labels[i]!, 'bn' + l));
  const tree: BacklashTree = { version: 1, rootId: 'bnA', nodes, edges };
  return {
    tree,
    initial: { angles: Object.fromEntries(labels.map((l) => ['bn' + l, '0'])) },
    history: {
      commands: [
        bc('h0', '0', '0'),
        bc('h1', '1', '1/2'),
        bc('h2', '2', '-1/2'),
        bc('h3', '3', '1/2'),
        bc('h4', '4', '-1/2'),
      ],
    },
  };
}

export const BACKLASH_PRESETS: Array<{
  key: string;
  name: string;
  hint: string;
  build: () => { tree: BacklashTree; initial: BacklashInitialState; history: BacklashCommandHistory };
}> = [
  { key: 'bl-single', name: '单级齿隙（题目算例 g=0.1）', hint: '根 0.3/0.15/-0.1 → 子 -0.2/-0.2/0', build: presetBacklashSingle },
  { key: 'bl-two', name: '两级齿隙（反向穿两个空程）', hint: '末轮由一轮实际输出驱动', build: presetBacklashTwoLevel },
  { key: 'bl-long', name: '四级长链多次往返', hint: '逐级空程耗散与累积回差', build: presetBacklashLongChain },
];
