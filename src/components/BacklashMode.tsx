/**
 * 齿隙模式布局：左＝结构/初态/历史编辑，中＝传动树画布 + 运行面板，右＝接触图例与演算明细。
 */
import { useState } from 'react';
import { sampleTrace } from '../engine/backlash';
import { useBacklashStore } from '../store/backlashStore';
import { BacklashEditorPanel } from './BacklashEditorPanel';
import { BacklashRunPanel } from './BacklashRunPanel';
import { BacklashTreeCanvas } from './BacklashTreeCanvas';

export function BacklashMode() {
  const { state } = useBacklashStore();
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const trace = state.trace;
  // 有运行快照就画快照树（与草稿隔离）；否则画草稿树，角全为 0
  const canvasTree = trace ? trace.tree : state.draftTree;
  const sample = trace ? sampleTrace(trace, state.cursor) : null;

  return (
    <div className="layout">
      <div>
        <BacklashEditorPanel />
      </div>

      <div>
        <div className="canvas-wrap">
          <BacklashTreeCanvas
            tree={canvasTree}
            sample={sample}
            selectedNodeId={selectedNodeId}
            onSelect={setSelectedNodeId}
          />
          <div className="disclaimer">
            准静态教具规则（无惯性，不宣称真实受力）：推进时先保子角不动，q=θ子−aθ父−b 将越上界则贴
            θ子=aθ父+b+g，越下界则贴 −g，界内停歇。只接受单根有向传动树，不接闭环或多驱动。
            边色：橙＝贴上界、蓝＝贴下界、绿＝界内停歇。
          </div>
        </div>
        <BacklashRunPanel />
      </div>

      <div>
        <div className="panel">
          <h2>运行快照与接触明细</h2>
          {!trace && <div className="status-line free">尚未演算：采用草稿后在中部“从初态演算”。</div>}
          {trace && (
            <>
              <div className="status-line ok">
                ✓ 已从初接触状态完整演算 {trace.events.length} 个事件；游标回到任意时刻都由时间线现算，不清零游隙
              </div>
              <h3>映射断点（贴边切换时刻）</h3>
              <div className="frame-scroll">
                <table className="motion-table">
                  <thead><tr><th>连接</th><th>时刻 t</th><th>贴边</th></tr></thead>
                  <tbody>
                    {trace.edgeBreakpoints.map((bp, i) => (
                      <tr key={i}>
                        <td className="mono">{bp.edgeId}</td>
                        <td className="mono">{bp.t.toString()}</td>
                        <td>{bp.side === 'upper' ? '贴上界 +g' : '贴下界 −g'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <h3>连接访问日志（逐单调分段沿树推进）</h3>
              <div className="frame-scroll">
                <table className="motion-table">
                  <thead><tr><th>连接</th><th>段区间</th><th>父增量</th><th>结果</th></tr></thead>
                  <tbody>
                    {trace.accessLog.map((v, i) => (
                      <tr key={i}>
                        <td className="mono">{v.edgeId}</td>
                        <td className="mono">[{v.t0.toString()},{v.t1.toString()}]</td>
                        <td className="mono">{v.parentDelta.toString()}</td>
                        <td>
                          {v.outcome === 'split' ? `停歇→贴${v.switchSide === 'upper' ? '上界' : '下界'}`
                            : v.outcome === 'dormant' ? '全程停歇'
                            : v.outcome === 'touch-at-end' ? '段末触边' : '父未动'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
