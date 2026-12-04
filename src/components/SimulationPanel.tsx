/**
 * 模拟面板：仅在已采用工程具备启动资格时可启动。
 * 启动即拍快照，之后所有帧都从快照的有理运动式重算；
 * 全局只有一个模拟时钟，各独立分量共享同一有理时间。
 */
import { useEffect, useRef, useState } from 'react';
import { frameTableToDto } from '../engine/serialize';
import { useStore } from '../store/store';

export function SimulationPanel() {
  const { state, dispatch } = useStore();
  const [stepText, setStepText] = useState('1/4');
  const [gotoText, setGotoText] = useState('0');
  const timer = useRef<number | null>(null);

  const sim = state.sim;
  const qualified = state.adoptedSolution?.ok === true;

  // 播放时钟：每个壁钟节拍推进一个有理步长（节拍只决定节奏，不参与角度运算）
  useEffect(() => {
    if (sim?.running) {
      timer.current = window.setInterval(() => dispatch({ type: 'SIM_TICK' }), 1000);
      return () => {
        if (timer.current !== null) window.clearInterval(timer.current);
      };
    }
    return undefined;
  }, [sim?.running, dispatch]);

  function exportFrameTable() {
    if (!sim) return;
    const dto = frameTableToDto({ snapshot: sim.snapshot, frames: sim.frames });
    const blob = new Blob([JSON.stringify(dto, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'gear-frame-table.json';
    a.click();
    URL.revokeObjectURL(url);
  }

  const lastFrame = sim?.frames[sim.frames.length - 1] ?? null;
  const wheelIds = sim ? sim.snapshot.project.wheels.map((w) => w.id) : [];

  return (
    <div className="panel">
      <h2>模拟运行（有理时间 · 启动快照隔离）</h2>

      {!sim && (
        <>
          {!qualified && (
            <div className="status-line free">
              当前采用稿不具备启动资格（有冲突或自由量），不能启动模拟
            </div>
          )}
          <div className="row">
            <label className="kv">单步步长（秒，有理数）</label>
            <input className="frac" value={stepText} onChange={(e) => setStepText(e.target.value)} />
            <button
              className="primary"
              disabled={!qualified}
              onClick={() => dispatch({ type: 'SIM_START', stepText })}
            >
              启动模拟
            </button>
          </div>
        </>
      )}

      {sim && (
        <>
          <div className="status-line ok">
            运行基于启动快照（{sim.snapshot.startedAt}）：之后的编辑不会改变这里的轮角
          </div>
          <div className="sim-controls">
            <button onClick={() => dispatch({ type: 'SIM_TICK' })}>单步 +{sim.stepText}s</button>
            <button onClick={() => dispatch({ type: 'SIM_SET_RUNNING', running: !sim.running })}>
              {sim.running ? '暂停' : '播放'}
            </button>
            <button
              onClick={() => {
                const n = Number(gotoText);
                if (Number.isInteger(n) && n >= 0) dispatch({ type: 'SIM_GOTO', index: n });
              }}
            >
              定位到帧
            </button>
            <input
              className="frac"
              value={gotoText}
              onChange={(e) => setGotoText(e.target.value)}
              style={{ width: 70 }}
            />
            <button className="danger" onClick={() => dispatch({ type: 'SIM_STOP' })}>结束模拟</button>
            <button onClick={exportFrameTable}>导出帧表 JSON</button>
          </div>

          <div className="row" style={{ marginTop: 8 }}>
            <span className="kv">当前帧 <b>{lastFrame?.index}</b></span>
            <span className="kv">时间 t=<b className="mono">{lastFrame?.time.toString()}</b> 秒</span>
            <span className="kv">状态 <b>{sim.running ? '播放中' : '已暂停'}</b></span>
          </div>

          <h3>帧表（不回绕角 θ / 屏幕角 θ mod 1，单位：圈）</h3>
          <div className="frame-scroll">
            <table className="frame-table">
              <thead>
                <tr>
                  <th>帧</th><th>t</th>
                  {sim.snapshot.project.wheels.map((w) => (
                    <th key={w.id}>{w.label} θ / 屏显</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sim.frames.map((f) => (
                  <tr key={f.index}>
                    <td>{f.index}</td>
                    <td className="mono">{f.time.toString()}</td>
                    {wheelIds.map((id) => (
                      <td key={id} className="mono">
                        {f.angles[id]!.toString()} / {f.wrappedAngles[id]}
                      </td>
                    ))}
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
