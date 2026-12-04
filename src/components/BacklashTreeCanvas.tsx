/**
 * 齿隙模式传动树画布：有向边 parent → child，边色表示当前接触侧，
 * 节点半径线随当前屏幕角旋转。坐标仅用于示意，运动学判断全部在引擎里。
 */
import { Fraction } from '../engine/fraction';
import type { TraceSample } from '../engine/backlash';
import type { BacklashTree } from '../engine/backlash';

const CONTACT_COLOR: Record<string, string> = {
  upper: '#e0a431',
  lower: '#4f9cf9',
  free: '#3fb96b',
};
const CONTACT_TEXT: Record<string, string> = {
  upper: '贴上界 +g',
  lower: '贴下界 −g',
  free: '界内停歇',
};

interface Props {
  tree: BacklashTree;
  sample: TraceSample | null;
  selectedNodeId: string | null;
  onSelect: (id: string) => void;
}

export function BacklashTreeCanvas({ tree, sample, selectedNodeId, onSelect }: Props) {
  const width = 1040;
  const height = 460;
  const nodeMap = new Map(tree.nodes.map((n) => [n.id, n]));

  function angleOf(id: string): Fraction {
    return sample?.angles[id] ?? Fraction.ZERO;
  }

  return (
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="齿隙传动树示意图">
      <defs>
        <marker id="bl-arrow" markerWidth="9" markerHeight="9" refX="8" refY="3" orient="auto" markerUnits="strokeWidth">
          <path d="M0,0 L8,3 L0,6 Z" fill="#8b98a8" />
        </marker>
      </defs>

      {tree.edges.map((e) => {
        const p = nodeMap.get(e.parentId);
        const c = nodeMap.get(e.childId);
        if (!p || !c) return null;
        const st = sample?.edgeStates[e.id];
        const color = st ? CONTACT_COLOR[st.contact] : '#5a6b80';
        const mx = (p.x + c.x) / 2;
        const my = (p.y + c.y) / 2 - 12;
        return (
          <g key={e.id}>
            <line
              x1={p.x} y1={p.y} x2={c.x} y2={c.y}
              stroke={color} strokeWidth={st && st.contact !== 'free' ? 2.6 : 1.6}
              markerEnd="url(#bl-arrow)" opacity={0.9}
            />
            <text x={mx} y={my} fill={color} fontSize="11" textAnchor="middle">
              a={e.a} b={e.b} g={e.g}
              {st ? `｜q=${st.q.toString()} ${CONTACT_TEXT[st.contact]}` : ''}
            </text>
          </g>
        );
      })}

      {tree.nodes.map((n) => {
        const angle = angleOf(n.id);
        const deg = angle.modOneDegrees();
        const radius = 34;
        const isRoot = n.id === tree.rootId;
        const selected = selectedNodeId === n.id;
        return (
          <g key={n.id} onClick={() => onSelect(n.id)} style={{ cursor: 'pointer' }}>
            <circle
              cx={n.x} cy={n.y} r={radius}
              fill={selected ? 'rgba(79,156,249,0.18)' : 'rgba(255,255,255,0.04)'}
              stroke={isRoot ? '#e0a431' : selected ? '#4f9cf9' : '#9fb0c3'}
              strokeWidth={selected || isRoot ? 2.4 : 1.5}
            />
            <line
              x1={n.x} y1={n.y} x2={n.x + radius} y2={n.y}
              stroke="#e0a431" strokeWidth={2.5}
              transform={`rotate(${deg} ${n.x} ${n.y})`}
            />
            <circle cx={n.x} cy={n.y} r={3.2} fill="#e0a431" />
            <text x={n.x} y={n.y - radius - 10} fill="#dce4ee" fontSize="13" textAnchor="middle" fontWeight={650}>
              {n.label}{isRoot ? '（驱动根）' : ''}
            </text>
            <text x={n.x} y={n.y + radius + 16} fill="#8b98a8" fontSize="11" textAnchor="middle" className="mono">
              θ={angle.toString()}（屏显 {angle.modOne().toString()}）
            </text>
          </g>
        );
      })}

      {tree.nodes.length === 0 && (
        <text x={width / 2} y={height / 2} fill="#5a6b80" fontSize="15" textAnchor="middle">
          空齿隙树：从左侧添加成员与有向父连接
        </text>
      )}
    </svg>
  );
}
