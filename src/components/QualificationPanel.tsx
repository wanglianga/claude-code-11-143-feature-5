/**
 * 约束资格面板：展示草稿实时求解预览。
 * - 冲突：整次拒绝的原因（含闭环路径）；
 * - 自由量：缺初相/角速的连通分量，不补不能启动；
 * - 生成森林/回边：标明每条关系身份与闭环核定对象；
 * - 每轮角速与来源路径：驱动直给或沿哪些关系传播。
 */
import { useStore } from '../store/store';

const KIND_CN: Record<string, string> = { external: '外啮合', internal: '内啮合', coaxial: '同轴' };

function originText(origin: { type: string }): string {
  if (origin.type === 'drive') return '驱动直给';
  if (origin.type === 'free') return '自由量（未定）';
  return '关系传播';
}

export function QualificationPanel() {
  const { state, dispatch } = useStore();
  const preview = state.preview;
  const draft = state.draft;
  const backSet = new Set(preview.backRelationIds);

  return (
    <div className="panel">
      <h2>约束资格（待采用稿实时预览 · 精确有理判定）</h2>

      {preview.conflicts.length === 0 && preview.freeVariables.length === 0 && (
        <div className="status-line ok">✓ 全部约束在整个模拟区间逐点成立，具备启动资格</div>
      )}
      {preview.conflicts.length > 0 && (
        <div className="status-line bad">✗ 存在 {preview.conflicts.length} 项冲突，采用将被整次拒绝（不允许打滑）</div>
      )}
      {preview.conflicts.length === 0 && preview.freeVariables.length > 0 && (
        <div className="status-line free">
          ◇ 无冲突，但有 {preview.freeVariables.length} 个未约束自由量，补齐有理初值与角速前不能启动
        </div>
      )}
      {preview.conflicts.length === 0 && preview.lockedComponentRoots.length > 0 && (
        <div className="status-line free">
          🔒 闭环锁死 {preview.lockedComponentRoots.length} 个分量（根轮 {preview.lockedComponentRoots.join('、')}）：
          回边把角速压成 0，唯一解是静止；此时加任何非零驱动都会被拒绝（不允许打滑）
        </div>
      )}

      {preview.conflicts.map((c, i) => (
        <div key={i} className="conflict-item">
          <b>[{c.subjectType === 'drive' ? '驱动' : '关系'} {c.subjectId}]</b> {c.message}
          {c.cycle && (
            <div className="path-line">
              闭环：
              {c.cycle
                .map((e) => `${e.fromId}→${e.toId}（${KIND_CN[e.kind]}·${e.relationId}）`)
                .join(' ⇒ ')}
            </div>
          )}
        </div>
      ))}

      {preview.freeVariables.map((f, i) => (
        <div key={i} className="free-item">
          <b>自由分量（根轮 {f.componentRoot}）</b>：{f.message}
          <div className="path-line">成员：{f.wheelIds.join('、')}</div>
        </div>
      ))}

      <h3>关系身份：生成森林与回边</h3>
      <div className="row">
        {draft.relations.length === 0 && <span className="kv">暂无关系</span>}
        {draft.relations.map((r) => (
          <span key={r.id} className={'badge ' + r.kind + (backSet.has(r.id) ? ' back' : ' tree')}>
            {r.id} {KIND_CN[r.kind]} {backSet.has(r.id) ? '·回边核定' : '·树边'}
          </span>
        ))}
      </div>
      <div className="meta kv" style={{ marginBottom: 8 }}>
        连通分量 {preview.components.length} 个；树边 {preview.forestRelationIds.length} 条，回边 {preview.backRelationIds.length} 条。
      </div>

      <h3>每轮初相 / 角速 / 来源</h3>
      <table className="motion-table">
        <thead>
          <tr><th>轮</th><th>初相 p（圈）</th><th>角速 v（圈/秒）</th><th>来源</th></tr>
        </thead>
        <tbody>
          {draft.wheels.map((w) => {
            const m = preview.motions[w.id];
            return (
              <tr key={w.id}>
                <td>{w.label}</td>
                <td className="mono">{m ? m.initialPhase.toString() : '—'}</td>
                <td className="mono">{m ? m.velocity.toString() : '—'}</td>
                <td>
                  {m ? originText(m.origin) : '—'}
                  {m?.origin.type === 'propagated' && (
                    <div className="path-line">
                      {m.origin.path
                        .map((e) => `${e.fromId}→${e.toId}（${e.relationId}）`)
                        .join(' ⇒ ')}
                    </div>
                  )}
                  {m?.origin.type === 'drive' && <div className="path-line">驱动 {m.origin.driveId}</div>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <h3>采用与历史</h3>
      <div className="row">
        <button
          className="primary"
          disabled={preview.conflicts.length > 0}
          onClick={() => dispatch({ type: 'APPLY' })}
          title={preview.conflicts.length > 0 ? '存在冲突，不能采用' : '把草稿采用为约束资格基线'}
        >
          采用草稿
        </button>
        <button onClick={() => dispatch({ type: 'DISCARD' })} disabled={!state.adopted}>回到已采用稿</button>
        <button onClick={() => dispatch({ type: 'UNDO' })} disabled={state.undoStack.length === 0}>撤销</button>
        <button onClick={() => dispatch({ type: 'REDO' })} disabled={state.redoStack.length === 0}>恢复</button>
        <span className="kv grow" style={{ textAlign: 'right' }}>
          {state.adopted ? '已有采用基线' : '尚未采用任何工程'}
        </span>
      </div>

      {state.rejection && (
        <div className="modal-backdrop" onClick={() => dispatch({ type: 'CLEAR_REJECTION' })}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>整次拒绝：冲突编辑未生效</h2>
            <p className="kv">已采用工程与运行快照保持原样，以下冲突必须先在草稿中消除：</p>
            {state.rejection.map((c, i) => (
              <div key={i} className="conflict-item">
                <b>[{c.subjectId}]</b> {c.message}
                {c.cycle && (
                  <div className="path-line">
                    {c.cycle.map((e) => `${e.fromId}→${e.toId}（${e.relationId}）`).join(' ⇒ ')}
                  </div>
                )}
              </div>
            ))}
            <div className="row" style={{ marginTop: 10 }}>
              <button className="primary" onClick={() => dispatch({ type: 'CLEAR_REJECTION' })}>知道了，回去改</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
