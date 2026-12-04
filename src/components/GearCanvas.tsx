/**
 * SVG 画轴：只画“关系拓扑 + 轮的当前屏幕角”，是虚构教具示意图。
 * 圆的半径只按齿数做视觉缩放，相邻轮是否贴合不代表真实齿形接触，
 * 任何运动学判断都不读取这里的像素距离。
 */
import { Fraction } from '../engine/fraction';
import type { Project, Relation, SolverResult } from '../engine/types';

const KIND_LABEL: Record<Relation['kind'], string> = {
  external: '外啮合',
  internal: '内啮合',
  coaxial: '刚性同轴',
};

interface Props {
  project: Project;
  solution: SolverResult | null;
  /** 当前帧每轮的不回绕角度（模拟中）；缺省回退到初相。 */
  frameAngles?: Record<string, Fraction>;
  backRelationIds: Set<string>;
  selectedWheelId: string | null;
  onSelect: (id: string) => void;
}

function visualRadius(teeth: number): number {
  return Math.min(62, 20 + teeth * 0.55);
}

export function GearCanvas({ project, solution, frameAngles, backRelationIds, selectedWheelId, onSelect }: Props) {
  const width = 1040;
  const height = 520;
  const wheelMap = new Map(project.wheels.map((w) => [w.id, w]));

  function angleOf(id: string): Fraction {
    if (frameAngles && frameAngles[id]) return frameAngles[id]!;
    const m = solution?.motions[id];
    return m ? m.initialPhase : Fraction.ZERO;
  }

  return (
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="传动关系示意图">
      <defs>
        <marker id="arrow" markerWidth="9" markerHeight="9" refX="8" refY="3" orient="auto" markerUnits="strokeWidth">
          <path d="M0,0 L8,3 L0,6 Z" fill="#8b98a8" />
        </marker>
      </defs>

      {/* 关系边 */}
      {project.relations.map((r) => {
        const a = wheelMap.get(r.aId);
        const b = wheelMap.get(r.bId);
        if (!a || !b) return null;
        const isBack = backRelationIds.has(r.id);
        const color = r.kind === 'external' ? '#f0a35e' : r.kind === 'internal' ? '#5ec8a8' : '#7db4f5';
        const mx = (a.x + b.x) / 2;
        const my = (a.y + b.y) / 2 - 10;
        return (
          <g key={r.id}>
            <line
              x1={a.x}
              y1={a.y}
              x2={b.x}
              y2={b.y}
              stroke={color}
              strokeWidth={isBack ? 2.4 : 1.6}
              strokeDasharray={isBack ? '7 5' : undefined}
              opacity={0.85}
              markerEnd="url(#arrow)"
            />
            <text x={mx} y={my} fill={color} fontSize="11" textAnchor="middle">
              {KIND_LABEL[r.kind]} b={r.phase}{isBack ? '（回边）' : ''}
            </text>
          </g>
        );
      })}

      {/* 轮 */}
      {project.wheels.map((w) => {
        const radius = visualRadius(w.teeth);
        const angle = angleOf(w.id);
        const deg = angle.modOneDegrees();
        const motion = solution?.motions[w.id];
        const selected = selectedWheelId === w.id;
        // 齿形示意：圆周上的小刻线，仅装饰
        const ticks = Array.from({ length: 12 }, (_, i) => {
          const a = (i / 12) * Math.PI * 2;
          return {
            x1: w.x + Math.cos(a) * radius,
            y1: w.y + Math.sin(a) * radius,
            x2: w.x + Math.cos(a) * (radius + 5),
            y2: w.y + Math.sin(a) * (radius + 5),
          };
        });
        return (
          <g key={w.id} onClick={() => onSelect(w.id)} style={{ cursor: 'pointer' }}>
            <circle
              cx={w.x}
              cy={w.y}
              r={radius}
              fill={selected ? 'rgba(79,156,249,0.18)' : 'rgba(255,255,255,0.04)'}
              stroke={selected ? '#4f9cf9' : '#9fb0c3'}
              strokeWidth={selected ? 2.4 : 1.5}
            />
            {ticks.map((t, i) => (
              <line key={i} {...t} stroke="#5a6b80" strokeWidth={1.2} />
            ))}
            {/* 相位标记：随当前屏幕角旋转的半径线 */}
            <line
              x1={w.x}
              y1={w.y}
              x2={w.x + radius}
              y2={w.y}
              stroke="#e0a431"
              strokeWidth={2.5}
              transform={`rotate(${deg} ${w.x} ${w.y})`}
            />
            <circle cx={w.x} cy={w.y} r={3.2} fill="#e0a431" />
            <text x={w.x} y={w.y - radius - 12} fill="#dce4ee" fontSize="13" textAnchor="middle" fontWeight={650}>
              {w.label}（{w.id}）
            </text>
            <text x={w.x} y={w.y + radius + 18} fill="#8b98a8" fontSize="11" textAnchor="middle">
              z={w.teeth} θ≡{angle.modOne().toString()}
            </text>
            <text x={w.x} y={w.y + radius + 32} fill="#8b98a8" fontSize="11" textAnchor="middle">
              {motion ? `v=${motion.velocity.toString()} 圈/秒` : '运动未定'}
            </text>
          </g>
        );
      })}

      {project.wheels.length === 0 && (
        <text x={width / 2} y={height / 2} fill="#5a6b80" fontSize="15" textAnchor="middle">
          空工程：从左侧添加轮、关系与驱动
        </text>
      )}
    </svg>
  );
}
