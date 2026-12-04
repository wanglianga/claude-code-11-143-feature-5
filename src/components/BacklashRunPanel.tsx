/**
 * 齿隙运行面板：从已采用三态完整演算；游标可推进/回到任意历史时刻，
 * 事件表给出每个事件的角、各边游隙 q 与接触侧；并展示连接访问、映射断点与重算范围。
 */
import { useEffect, useRef, useState } from 'react';
import { Fraction } from '../engine/fraction';
import {
  backlashTraceToDto,
  sampleTrace,
  traceTimeBounds,
} from '../engine/backlash';
import { useBacklashStore, backlashDraftsDirty } from '../store/backlashStore';
import { BacklashHistoryChart } from './BacklashCharts';
import { BacklashOverlayChart } from './BacklashCharts';

const CONTACT_CN: Record<string, string> = { upper: '贴上界', lower: '贴下界', free: '界内' };

export function BacklashRunPanel() {
  const { state, dispatch } = useBacklashStore();
  const [gotoText, setGotoText] = useState('0');
  const timer = useRef<number | null>(null);

  useEffect(() => {
    if (state.running && state.trace) {
      timer.current = window.setInterval(() => dispatch({ type: 'BL_TICK' }), 700);
      return () => {
        if (timer.current !== null) window.clearInterval(timer.current);
      };
    }
    return undefined;
  }, [state.running, state.trace, dispatch]);

  const trace = state.trace;
  const sample = trace ? sampleTrace(trace, state.cursor) : null;
  const adoptedReady = state.adoptedTree !== null;

  function exportTrace() {
    if (!trace) return;
    const dto = backlashTraceToDto(trace);
    const blob = new Blob([JSON.stringify(dto, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'backlash-trace.json';
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="panel">
      <h2>准静态齿隙演算（无惯性教具规则 · 不宣称真实受力）</h2>

      {state.stale && (
        <div className="status-line free">
          ◇ 采用内容相对运行快照已变化，后续状态待重演
          {state.recomputeFromIndex !== null && `：最早差异在指令下标 ${state.recomputeFromIndex}，该下标之后需重算`}
        </div>
      )}
      {state.reviveErrors.length > 0 && (
        <div className="conflict-item">
          刷新恢复时旧重演未通过核对已作废：{state.reviveErrors.join('；')}
        </div>
      )}
      {backlashDraftsDirty(state) && (
        <div className="status-line free">
          ◇ 草稿有未采用修改：演算只运行已采用内容，请先在左栏「采用草稿」（含拖拽历史后的修改）
        </div>
      )}

      <div className="sim-controls">
        <button
          className="primary"
          disabled={!adoptedReady}
          onClick={() => dispatch({ type: 'BL_RUN' })}
          title={state.stale ? '按当前采用内容重新演算' : '从初接触状态完整演算'}
        >
          {state.stale || !trace ? '从初态演算' : '重新演算'}
        </button>
        <button disabled={!trace} onClick={() => dispatch({ type: 'BL_SET_RUNNING', running: !state.running })}>
          {state.running ? '暂停' : '播放'}
        </button>
        <button disabled={!trace || state.running} onClick={() => dispatch({ type: 'BL_TICK' })}>
          单步 +{state.stepText}s
        </button>
        <input
          className="frac"
          value={state.stepText}
          onChange={(e) => dispatch({ type: 'BL_SET_STEP', stepText: e.target.value })}
          style={{ width: 64 }}
          aria-label="单步步长"
        />
        <input
          className="frac"
          value={gotoText}
          onChange={(e) => setGotoText(e.target.value)}
          style={{ width: 70 }}
          aria-label="定位时刻"
        />
        <button
          disabled={!trace}
          onClick={() => {
            try {
              dispatch({ type: 'BL_GOTO', t: Fraction.parse(gotoText) });
            } catch {
              /* 非法有理输入忽略 */
            }
          }}
        >
          回到时刻
        </button>
        <button className="danger" disabled={!trace} onClick={() => dispatch({ type: 'BL_STOP' })}>结束</button>
        <button disabled={!trace} onClick={exportTrace}>导出事件 JSON</button>
      </div>

      {trace && (
        <>
          <div className="row" style={{ marginTop: 8 }}>
            <span className="kv">游标 t=<b className="mono">{state.cursor.toString()}</b></span>
            <span className="kv">状态 <b>{state.running ? '播放中' : '已暂停'}</b></span>
            <span className="kv">范围 <b className="mono">{traceTimeBounds(trace).t0.toString()}~{traceTimeBounds(trace).tEnd.toString()}</b></span>
          </div>

          <h3>根角与末轮角叠图（停歇平台与回差）</h3>
          <BacklashOverlayChart trace={trace} />

          <h3>驱动历史（可直接拖拽节点，改完需重新采用、演算）</h3>
          <BacklashHistoryChart
            history={state.draftHistory}
            onChange={(h) => dispatch({ type: 'BL_DRAFT_HISTORY', history: h })}
          />

          {sample && (
            <>
              <h3>当前时刻各成员角与各边游隙</h3>
              <table className="motion-table">
                <thead>
                  <tr><th>连接</th><th>游隙 q</th><th>区间 [−g, g]</th><th>接触侧</th></tr>
                </thead>
                <tbody>
                  {trace.tree.edges.map((e) => {
                    const st = sample.edgeStates[e.id]!;
                    return (
                      <tr key={e.id}>
                        <td className="mono">{e.id}</td>
                        <td className="mono">{st.q.toString()}</td>
                        <td className="mono">[{Fraction.parse(e.g).neg().toString()}, {e.g}]</td>
                        <td>{CONTACT_CN[st.contact]}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </>
          )}

          <h3>
            事件表（{trace.events.length} 个事件 · 连接访问 {trace.cost.edgeVisits} 次 ·
            映射断点 {trace.cost.breakpoints} 个 · 单调段 {trace.cost.commandSegments} 段）
          </h3>
          <div className="frame-scroll">
            <table className="frame-table">
              <thead>
                <tr>
                  <th>#</th><th>t</th><th>类型</th>
                  {trace.tree.nodes.map((n) => <th key={n.id}>{n.label} θ</th>)}
                  {trace.tree.edges.map((e) => <th key={e.id}>{e.id} q/侧</th>)}
                </tr>
              </thead>
              <tbody>
                {trace.events.map((ev) => (
                  <tr key={ev.index} style={ev.t.eq(state.cursor) ? { background: 'rgba(79,156,249,0.14)' } : undefined}>
                    <td>{ev.index}</td>
                    <td className="mono">{ev.t.toString()}</td>
                    <td>{ev.kind === 'start' ? '起始' : ev.kind === 'command' ? '指令' : '拐点'}</td>
                    {trace.tree.nodes.map((n) => (
                      <td key={n.id} className="mono">{ev.angles[n.id]!.toString()}</td>
                    ))}
                    {trace.tree.edges.map((e) => {
                      const st = ev.edgeStates[e.id]!;
                      return <td key={e.id} className="mono">{st.q.toString()}/{CONTACT_CN[st.contact]}</td>;
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
