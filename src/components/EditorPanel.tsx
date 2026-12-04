/**
 * 编辑面板：所有操作只改草稿（待采用稿），不直接动已采用工程与运行快照。
 */
import { useRef, useState } from 'react';
import { PRESETS } from '../engine/presets';
import { projectToJson, validateProjectShape } from '../engine/serialize';
import type { Project, RelationKind } from '../engine/types';
import { useStore } from '../store/store';
import {
  addDrive,
  addRelation,
  addWheel,
  removeDrive,
  removeRelation,
  removeWheel,
  updateDrive,
  updateRelation,
  updateWheel,
} from '../store/ops';

const KIND_NAME: Record<RelationKind, string> = {
  external: '外啮合 θB=-(zA/zB)θA+b',
  internal: '内啮合 θB=(zA/zB)θA+b',
  coaxial: '刚性同轴 θB=θA+b',
};

export function EditorPanel() {
  const { state, dispatch } = useStore();
  const draft = state.draft;
  const fileRef = useRef<HTMLInputElement>(null);
  const [newLabel, setNewLabel] = useState('');
  const [newTeeth, setNewTeeth] = useState(20);
  const [relKind, setRelKind] = useState<RelationKind>('external');
  const [relA, setRelA] = useState('');
  const [relB, setRelB] = useState('');
  const [relPhase, setRelPhase] = useState('0');
  const [drvWheel, setDrvWheel] = useState('');
  const [drvP, setDrvP] = useState('0');
  const [drvV, setDrvV] = useState('1');

  const replace = (next: Project) => dispatch({ type: 'DRAFT_REPLACE', project: next });

  function exportJson() {
    const blob = new Blob([projectToJson(draft)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'gear-project.json';
    a.click();
    URL.revokeObjectURL(url);
  }

  function importJson(file: File) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        const verdict = validateProjectShape(parsed);
        if (!verdict.ok) {
          alert('工程 JSON 形态不合法：\n' + verdict.errors.join('\n'));
          return;
        }
        replace(verdict.project);
      } catch (e) {
        alert('JSON 解析失败：' + (e as Error).message);
      }
    };
    reader.readAsText(file);
  }

  return (
    <div>
      <div className="panel">
        <h2>演示预设（虚构教具）</h2>
        <div className="preset-row">
          {PRESETS.map((p) => (
            <button
              key={p.key}
              className="tiny"
              title={p.hint}
              onClick={() => replace(p.build())}
            >
              {p.name}
            </button>
          ))}
        </div>
        <div className="row" style={{ marginTop: 8 }}>
          <button className="tiny" onClick={exportJson}>导出工程 JSON</button>
          <button className="tiny" onClick={() => fileRef.current?.click()}>导入工程 JSON</button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json"
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) importJson(f);
              e.target.value = '';
            }}
          />
        </div>
      </div>

      <div className="panel">
        <h2>轮（稳定编号 · 正整数齿数）</h2>
        <div className="row">
          <input placeholder="标号" value={newLabel} onChange={(e) => setNewLabel(e.target.value)} />
          <input
            type="number" min={1} step={1} value={newTeeth}
            onChange={(e) => setNewTeeth(Number(e.target.value))}
          />
          <button
            className="primary tiny"
            onClick={() => replace(addWheel(draft, newLabel, newTeeth))}
          >
            加轮
          </button>
        </div>
        <div className="scroll-y">
          {draft.wheels.map((w) => (
            <div
              key={w.id}
              className={'entity' + (state.selectedWheelId === w.id ? ' selected' : '')}
              onClick={() => dispatch({ type: 'SELECT', wheelId: w.id })}
            >
              <div className="head">
                <b>{w.label}</b>
                <button className="tiny danger" onClick={(e) => { e.stopPropagation(); replace(removeWheel(draft, w.id)); }}>
                  删除
                </button>
              </div>
              <div className="row" style={{ marginTop: 5 }} onClick={(e) => e.stopPropagation()}>
                <input
                  value={w.label}
                  onChange={(e) => replace(updateWheel(draft, w.id, { label: e.target.value }))}
                />
                <label className="kv">z</label>
                <input
                  type="number" min={1} step={1} style={{ width: 80 }}
                  value={w.teeth}
                  onChange={(e) => replace(updateWheel(draft, w.id, { teeth: Number(e.target.value) }))}
                />
              </div>
              <div className="meta">编号 {w.id}（删除关系/撤销都不会复用）</div>
            </div>
          ))}
        </div>
      </div>

      <div className="panel">
        <h2>关系（有理相位 b，单位：圈）</h2>
        <select value={relKind} onChange={(e) => setRelKind(e.target.value as RelationKind)}>
          {(Object.keys(KIND_NAME) as RelationKind[]).map((k) => (
            <option key={k} value={k}>{KIND_NAME[k]}</option>
          ))}
        </select>
        <div className="row" style={{ marginTop: 6 }}>
          <select value={relA} onChange={(e) => setRelA(e.target.value)}>
            <option value="">A 端…</option>
            {draft.wheels.map((w) => <option key={w.id} value={w.id}>{w.label}</option>)}
          </select>
          <select value={relB} onChange={(e) => setRelB(e.target.value)}>
            <option value="">B 端…</option>
            {draft.wheels.map((w) => <option key={w.id} value={w.id}>{w.label}</option>)}
          </select>
        </div>
        <div className="row">
          <label className="kv">b=</label>
          <input className="frac" value={relPhase} onChange={(e) => setRelPhase(e.target.value)} />
          <button
            className="primary tiny"
            disabled={!relA || !relB || relA === relB}
            onClick={() => { replace(addRelation(draft, relKind, relA, relB, relPhase)); }}
          >
            连关系
          </button>
        </div>
        <div className="scroll-y">
          {draft.relations.map((r) => {
            const wa = draft.wheels.find((w) => w.id === r.aId)?.label ?? '?';
            const wb = draft.wheels.find((w) => w.id === r.bId)?.label ?? '?';
            return (
              <div key={r.id} className="entity">
                <div className="head">
                  <span className={'badge ' + r.kind}>{KIND_NAME[r.kind].split(' ')[0]}</span>
                  <button className="tiny danger" onClick={() => replace(removeRelation(draft, r.id))}>删除</button>
                </div>
                <div className="meta">{wa} → {wb}（{r.id}）</div>
                <div className="row" style={{ marginTop: 4 }}>
                  <label className="kv">b=</label>
                  <input
                    className="frac"
                    value={r.phase}
                    onChange={(e) => replace(updateRelation(draft, r.id, { phase: e.target.value }))}
                  />
                  <select
                    value={r.kind}
                    onChange={(e) => replace(updateRelation(draft, r.id, { kind: e.target.value as RelationKind }))}
                  >
                    {(Object.keys(KIND_NAME) as RelationKind[]).map((k) => (
                      <option key={k} value={k}>{KIND_NAME[k].split(' ')[0]}</option>
                    ))}
                  </select>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="panel">
        <h2>驱动 θ=p+v·t（p、v 均为有理数）</h2>
        <div className="row">
          <select value={drvWheel} onChange={(e) => setDrvWheel(e.target.value)}>
            <option value="">选轮…</option>
            {draft.wheels.map((w) => <option key={w.id} value={w.id}>{w.label}</option>)}
          </select>
        </div>
        <div className="row">
          <label className="kv">p=</label>
          <input className="frac" value={drvP} onChange={(e) => setDrvP(e.target.value)} />
          <label className="kv">v=</label>
          <input className="frac" value={drvV} onChange={(e) => setDrvV(e.target.value)} />
          <button
            className="primary tiny"
            disabled={!drvWheel}
            onClick={() => { replace(addDrive(draft, drvWheel, drvP, drvV)); }}
          >
            加驱动
          </button>
        </div>
        <div className="scroll-y">
          {draft.drives.map((d) => {
            const w = draft.wheels.find((x) => x.id === d.wheelId)?.label ?? '?';
            return (
              <div key={d.id} className="entity">
                <div className="head">
                  <b>驱动 → {w}</b>
                  <button className="tiny danger" onClick={() => replace(removeDrive(draft, d.id))}>删除</button>
                </div>
                <div className="row" style={{ marginTop: 4 }}>
                  <label className="kv">p=</label>
                  <input className="frac" value={d.initialPhase}
                    onChange={(e) => replace(updateDrive(draft, d.id, { initialPhase: e.target.value }))} />
                  <label className="kv">v=</label>
                  <input className="frac" value={d.velocity}
                    onChange={(e) => replace(updateDrive(draft, d.id, { velocity: e.target.value }))} />
                </div>
                <div className="meta">{d.id}</div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
