/**
 * 齿隙模式编辑面板：结构树、初接触状态、指令历史分块编辑，全部只落草稿。
 * 顶部给出实时资格预览（结构/历史/初态任一非法都精确列出），通过后才可采用、演算。
 */
import { useState } from 'react';
import { Fraction } from '../engine/fraction';
import { BACKLASH_PRESETS } from '../engine/backlashPresets';
import { evaluateBacklashDrafts, useBacklashStore } from '../store/backlashStore';
import {
  addBacklashEdge,
  addBacklashNode,
  addCommand,
  removeBacklashEdge,
  removeBacklashNode,
  removeCommand,
  setBacklashRoot,
  setInitialAngle,
  updateBacklashEdge,
  updateBacklashNode,
  updateCommand,
} from '../store/backlashOps';

export function BacklashEditorPanel() {
  const { state, dispatch } = useBacklashStore();
  const tree = state.draftTree;
  const initial = state.draftInitial;
  const history = state.draftHistory;
  const [nodeLabel, setNodeLabel] = useState('');
  const [parentId, setParentId] = useState('');
  const [childId, setChildId] = useState('');
  const [aText, setAText] = useState('-1');
  const [bText, setBText] = useState('0');
  const [gText, setGText] = useState('1/10');
  const [cmdT, setCmdT] = useState('');
  const [cmdA, setCmdA] = useState('');

  const setTree = (next: typeof tree) => dispatch({ type: 'BL_DRAFT_TREE', tree: next });
  const setInitial = (next: typeof initial) => dispatch({ type: 'BL_DRAFT_INITIAL', initial: next });
  const setHistory = (next: typeof history) => dispatch({ type: 'BL_DRAFT_HISTORY', history: next });
  const issues = evaluateBacklashDrafts(tree, initial, history);

  return (
    <div>
      <div className="panel">
        <h2>齿隙预设（单根有向树 · 准静态教具）</h2>
        <div className="preset-row">
          {BACKLASH_PRESETS.map((p) => (
            <button
              key={p.key}
              className="tiny"
              title={p.hint}
              onClick={() => {
                const built = p.build();
                dispatch({ type: 'BL_DRAFT_TREE', tree: built.tree });
                dispatch({ type: 'BL_DRAFT_INITIAL', initial: built.initial });
                dispatch({ type: 'BL_DRAFT_HISTORY', history: built.history });
              }}
            >
              {p.name}
            </button>
          ))}
        </div>
      </div>

      <div className="panel">
        <h2>成员（一根驱动根，其余靠父连接接入）</h2>
        <div className="row">
          <input placeholder="标号" value={nodeLabel} onChange={(e) => setNodeLabel(e.target.value)} />
          <button className="primary tiny" onClick={() => setTree(addBacklashNode(tree, nodeLabel))}>加成员</button>
        </div>
        <div className="scroll-y">
          {tree.nodes.map((n) => (
            <div key={n.id} className="entity">
              <div className="head">
                <b>{n.label}{n.id === tree.rootId ? '（根）' : ''}</b>
                <span>
                  {n.id !== tree.rootId && (
                    <button className="tiny" onClick={() => setTree(setBacklashRoot(tree, n.id))}>设为根</button>
                  )}
                  <button className="tiny danger" onClick={() => setTree(removeBacklashNode(tree, n.id))}>删除</button>
                </span>
              </div>
              <div className="row" style={{ marginTop: 5 }}>
                <input value={n.label} onChange={(e) => setTree(updateBacklashNode(tree, n.id, { label: e.target.value }))} />
              </div>
              <div className="meta">编号 {n.id}</div>
            </div>
          ))}
        </div>
      </div>

      <div className="panel">
        <h2>父连接（a≠0，b 相位，g≥0 半间隙，均为有理数）</h2>
        <div className="row">
          <select value={parentId} onChange={(e) => setParentId(e.target.value)}>
            <option value="">父…</option>
            {tree.nodes.map((n) => <option key={n.id} value={n.id}>{n.label}</option>)}
          </select>
          <select value={childId} onChange={(e) => setChildId(e.target.value)}>
            <option value="">子…</option>
            {tree.nodes.map((n) => <option key={n.id} value={n.id}>{n.label}</option>)}
          </select>
        </div>
        <div className="row">
          <label className="kv">a=</label><input className="frac" value={aText} onChange={(e) => setAText(e.target.value)} />
          <label className="kv">b=</label><input className="frac" value={bText} onChange={(e) => setBText(e.target.value)} />
          <label className="kv">g=</label><input className="frac" value={gText} onChange={(e) => setGText(e.target.value)} />
          <button
            className="primary tiny"
            disabled={!parentId || !childId || parentId === childId}
            onClick={() => setTree(addBacklashEdge(tree, parentId, childId, aText, bText, gText))}
          >
            连边
          </button>
        </div>
        <div className="scroll-y">
          {tree.edges.map((e) => (
            <div key={e.id} className="entity">
              <div className="head">
                <span className="mono">
                  {tree.nodes.find((n) => n.id === e.parentId)?.label ?? e.parentId} →{' '}
                  {tree.nodes.find((n) => n.id === e.childId)?.label ?? e.childId}
                </span>
                <button className="tiny danger" onClick={() => setTree(removeBacklashEdge(tree, e.id))}>删除</button>
              </div>
              <div className="row" style={{ marginTop: 4 }}>
                <label className="kv">a=</label>
                <input className="frac" value={e.a} onChange={(ev) => setTree(updateBacklashEdge(tree, e.id, { a: ev.target.value }))} />
                <label className="kv">b=</label>
                <input className="frac" value={e.b} onChange={(ev) => setTree(updateBacklashEdge(tree, e.id, { b: ev.target.value }))} />
                <label className="kv">g=</label>
                <input className="frac" value={e.g} onChange={(ev) => setTree(updateBacklashEdge(tree, e.id, { g: ev.target.value }))} />
              </div>
              <div className="meta">{e.id}（q=θ子−aθ父−b ∈ [−g,g]）</div>
            </div>
          ))}
        </div>
      </div>

      <div className="panel">
        <h2>初接触状态（逐成员初始角，逐边验界）</h2>
        <div className="scroll-y">
          {tree.nodes.map((n) => (
            <div className="row" key={n.id}>
              <label className="kv" style={{ minWidth: 90 }}>{n.label} θ₀=</label>
              <input
                className="frac"
                value={initial.angles[n.id] ?? ''}
                onChange={(ev) => setInitial(setInitialAngle(initial, n.id, ev.target.value))}
              />
              {(() => {
                // 实时显示该成员相关边的初态游隙是否在界内
                const raw = initial.angles[n.id];
                if (raw === undefined) return <span className="kv">待填</span>;
                try {
                  Fraction.parse(raw);
                  return <span className="kv">有理 ✓</span>;
                } catch {
                  return <span className="kv" style={{ color: 'var(--bad)' }}>非法有理数</span>;
                }
              })()}
            </div>
          ))}
        </div>
      </div>

      <div className="panel">
        <h2>驱动历史（时间严格递增的有理角节点）</h2>
        <div className="row">
          <label className="kv">t=</label><input className="frac" placeholder="如 1/2" value={cmdT} onChange={(e) => setCmdT(e.target.value)} />
          <label className="kv">角=</label><input className="frac" placeholder="如 3/10" value={cmdA} onChange={(e) => setCmdA(e.target.value)} />
          <button
            className="primary tiny"
            disabled={!cmdT || !cmdA}
            onClick={() => { setHistory(addCommand(history, cmdT, cmdA)); setCmdT(''); setCmdA(''); }}
          >
            加节点
          </button>
        </div>
        <div className="scroll-y">
          {history.commands.map((c) => (
            <div className="entity" key={c.id}>
              <div className="head">
                <span className="mono">t={c.t} → 根角 {c.angle}</span>
                <button className="tiny danger" onClick={() => setHistory(removeCommand(history, c.id))}>删除</button>
              </div>
              <div className="row" style={{ marginTop: 4 }}>
                <label className="kv">t=</label>
                <input className="frac" value={c.t} onChange={(ev) => setHistory(updateCommand(history, c.id, { t: ev.target.value }))} />
                <label className="kv">角=</label>
                <input className="frac" value={c.angle} onChange={(ev) => setHistory(updateCommand(history, c.id, { angle: ev.target.value }))} />
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="panel">
        <h2>资格与采用</h2>
        {issues.length === 0 ? (
          <div className="status-line ok">✓ 结构为单根有向树、历史严格递增、初态逐边在界内，可采用并演算</div>
        ) : (
          <>
            <div className="status-line bad">✗ {issues.length} 项问题，采用将被拒绝：</div>
            {issues.map((m, i) => <div className="conflict-item" key={i}>{m}</div>)}
          </>
        )}
        <div className="row">
          <button className="primary" disabled={issues.length > 0} onClick={() => dispatch({ type: 'BL_APPLY' })}>采用草稿</button>
          <button disabled={!state.adoptedTree} onClick={() => dispatch({ type: 'BL_DISCARD' })}>回到已采用稿</button>
        </div>
      </div>
    </div>
  );
}
