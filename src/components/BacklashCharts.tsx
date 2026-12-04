/**
 * 齿隙模式图表（纯展示用浮点，运动学结论仍以引擎 Fraction 为准）：
 *  - OverlayChart：根角与末轮角随时间叠图，停歇平台与回差环肉眼可辨；
 *  - HistoryChart：可拖拽的驱动历史节点，纵拖改根角、横拖改时间，按有理网格吸附。
 */
import { useRef, useState } from 'react';
import { Fraction } from '../engine/fraction';
import type { BacklashCommand, BacklashCommandHistory, BacklashTrace } from '../engine/backlash';

const W = 620;
const H = 240;
const PAD = 38;

function useScales(tMin: number, tMax: number, aMin: number, aMax: number) {
  const sx = (t: number) => PAD + ((t - tMin) / Math.max(1e-9, tMax - tMin)) * (W - 2 * PAD);
  const sy = (a: number) => H - PAD - ((a - aMin) / Math.max(1e-9, aMax - aMin)) * (H - 2 * PAD);
  return { sx, sy };
}

function num(f: Fraction): number {
  return Number(f.num) / Number(f.den);
}

/** 根角与末轮角叠图：折线顶点直接取事件时刻（指令点 ∪ 贴边拐点），分段线性与引擎一致。 */
export function BacklashOverlayChart({ trace }: { trace: BacklashTrace }) {
  // 末轮＝从根沿有向边 BFS 到达的最深成员（而非数组末位）
  const childMap = new Map<string, string[]>();
  for (const n of trace.tree.nodes) childMap.set(n.id, []);
  for (const e of trace.tree.edges) childMap.get(e.parentId)?.push(e.childId);
  const bfs: string[] = [trace.tree.rootId];
  for (const id of bfs) for (const kid of childMap.get(id) ?? []) bfs.push(kid);
  const lastId = bfs[bfs.length - 1]!;
  const pts = trace.events.map((ev) => ({
    t: num(ev.t),
    root: num(ev.angles[trace.tree.rootId]!),
    last: num(ev.angles[lastId]!),
  }));
  const tMin = pts[0]!.t;
  const tMax = pts[pts.length - 1]!.t;
  const angles = pts.flatMap((p) => [p.root, p.last]);
  const aMin = Math.min(...angles);
  const aMax = Math.max(...angles);
  const { sx, sy } = useScales(tMin, tMax, aMin, aMax);
  const rootLine = pts.map((p) => `${sx(p.t)},${sy(p.root)}`).join(' ');
  const lastLine = pts.map((p) => `${sx(p.t)},${sy(p.last)}`).join(' ');

  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="根角与末轮角叠图">
      <rect x={0} y={0} width={W} height={H} fill="#0b1017" rx={8} />
      <line x1={PAD} y1={sy(0)} x2={W - PAD} y2={sy(0)} stroke="#2b3645" strokeDasharray="4 4" />
      <polyline points={rootLine} fill="none" stroke="#e0a431" strokeWidth={2} />
      <polyline points={lastLine} fill="none" stroke="#4f9cf9" strokeWidth={2} />
      <text x={PAD} y={16} fill="#e0a431" fontSize={11}>驱动根角 θ_root（圈）</text>
      <text x={PAD + 190} y={16} fill="#4f9cf9" fontSize={11}>末轮 {lastId} 角（平台=停歇，错位=回差）</text>
      <text x={W - PAD} y={H - 12} fill="#8b98a8" fontSize={11} textAnchor="end">时间 t（秒）→</text>
      <text x={10} y={PAD + 4} fill="#8b98a8" fontSize={11}>{aMax.toFixed(2)}</text>
      <text x={10} y={H - PAD} fill="#8b98a8" fontSize={11}>{aMin.toFixed(2)}</text>
    </svg>
  );
}

const SNAP_T = 10; // 时间吸附到 1/10 秒
const SNAP_A = 20; // 角度吸附到 1/20 圈

interface HistoryProps {
  history: BacklashCommandHistory;
  onChange: (next: BacklashCommandHistory) => void;
}

/** 可拖拽驱动历史：拖动圆点后按有理网格吸附并写回精确分数字符串。 */
export function BacklashHistoryChart({ history, onChange }: HistoryProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const cmds = history.commands;
  if (cmds.length === 0) {
    return <div className="disclaimer">尚无指令节点，请在下方添加。</div>;
  }
  const tVals = cmds.map((c) => num(Fraction.parse(c.t)));
  const aVals = cmds.map((c) => num(Fraction.parse(c.angle)));
  const tMin = Math.min(...tVals);
  const tMax = Math.max(...tVals, tMin + 1);
  const aMin = Math.min(...aVals, 0);
  const aMax = Math.max(...aVals, 1);
  const { sx, sy } = useScales(tMin, tMax, aMin - 0.2, aMax + 0.2);

  function toSvgPoint(e: React.PointerEvent<SVGSVGElement>) {
    const svg = svgRef.current!;
    const rect = svg.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * W,
      y: ((e.clientY - rect.top) / rect.height) * H,
    };
  }

  function onMove(e: React.PointerEvent<SVGSVGElement>) {
    if (!dragId) return;
    const { x, y } = toSvgPoint(e);
    const t = tMin + ((x - PAD) / (W - 2 * PAD)) * (tMax - tMin);
    const a = aMin - 0.2 + ((H - PAD - y) / (H - 2 * PAD)) * (aMax + 0.4);
    const tSnap = Math.max(0, Math.round(t * SNAP_T)) / SNAP_T;
    const aSnap = Math.round(a * SNAP_A) / SNAP_A;
    onChange({
      commands: cmds.map((c) =>
        c.id === dragId
          ? { ...c, t: fractionText(tSnap, SNAP_T), angle: fractionText(aSnap, SNAP_A) }
          : c,
      ),
    });
  }

  const line = cmds.map((c) => `${sx(num(Fraction.parse(c.t)))},${sy(num(Fraction.parse(c.angle)))}`).join(' ');

  return (
    <svg
      ref={svgRef}
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label="可拖拽驱动历史"
      style={{ touchAction: 'none' }}
      onPointerMove={onMove}
      onPointerUp={() => setDragId(null)}
      onPointerLeave={() => setDragId(null)}
    >
      <rect x={0} y={0} width={W} height={H} fill="#0b1017" rx={8} />
      <line x1={PAD} y1={sy(0)} x2={W - PAD} y2={sy(0)} stroke="#2b3645" strokeDasharray="4 4" />
      <polyline points={line} fill="none" stroke="#e0a431" strokeWidth={1.8} />
      {cmds.map((c: BacklashCommand) => {
        const x = sx(num(Fraction.parse(c.t)));
        const y = sy(num(Fraction.parse(c.angle)));
        return (
          <g key={c.id}>
            <circle
              cx={x} cy={y} r={dragId === c.id ? 8 : 6}
              fill="#e0a431" stroke="#0b1017" strokeWidth={1.5}
              style={{ cursor: 'grab' }}
              onPointerDown={(e) => {
                e.preventDefault();
                setDragId(c.id);
              }}
            />
            <text x={x} y={y - 11} fill="#dce4ee" fontSize={10.5} textAnchor="middle" className="mono">
              ({c.t}, {c.angle})
            </text>
          </g>
        );
      })}
      <text x={W - PAD} y={H - 12} fill="#8b98a8" fontSize={11} textAnchor="end">
        拖圆点编辑（吸附 1/{SNAP_T} 秒、1/{SNAP_A} 圈），严格递增由资格校验把关
      </text>
    </svg>
  );
}

function fractionText(decimal: number, denom: number): string {
  const n = Math.round(decimal * denom);
  const f = Fraction.of(BigInt(n), BigInt(denom));
  return f.toString();
}
