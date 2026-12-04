/**
 * 草稿编辑操作：全部是返回新 Project 的纯函数。
 * 关系/驱动使用稳定 id，编辑相位、齿数都不改变身份；删轮级联清理引用它的关系与驱动。
 */
import { makeDrive, makeRelation, makeWheel, uid } from '../engine/presets';
import { cloneProject } from '../engine/serialize';
import type { Project, RelationKind } from '../engine/types';

export function addWheel(project: Project, label: string, teeth: number): Project {
  const p = cloneProject(project);
  const n = p.wheels.length;
  // 画板螺旋布点，仅影响 SVG 示意
  const x = 120 + (n % 4) * 170;
  const y = 130 + Math.floor(n / 4) * 170;
  p.wheels.push(makeWheel(label || `轮${n + 1}`, teeth, x, y));
  return p;
}

export function updateWheel(
  project: Project,
  id: string,
  patch: Partial<Pick<Project['wheels'][number], 'label' | 'teeth' | 'x' | 'y'>>,
): Project {
  const p = cloneProject(project);
  const w = p.wheels.find((x) => x.id === id);
  if (!w) return p;
  if (patch.teeth !== undefined) {
    if (!Number.isInteger(patch.teeth) || patch.teeth <= 0) return p;
    w.teeth = patch.teeth;
  }
  if (patch.label !== undefined) w.label = patch.label;
  if (patch.x !== undefined) w.x = patch.x;
  if (patch.y !== undefined) w.y = patch.y;
  return p;
}

export function removeWheel(project: Project, id: string): Project {
  const p = cloneProject(project);
  p.wheels = p.wheels.filter((w) => w.id !== id);
  p.relations = p.relations.filter((r) => r.aId !== id && r.bId !== id);
  p.drives = p.drives.filter((d) => d.wheelId !== id);
  return p;
}

export function addRelation(
  project: Project,
  kind: RelationKind,
  aId: string,
  bId: string,
  phase: string,
): Project {
  const p = cloneProject(project);
  p.relations.push(makeRelation(kind, aId, bId, phase));
  return p;
}

export function updateRelation(
  project: Project,
  id: string,
  patch: Partial<Project['relations'][number]>,
): Project {
  const p = cloneProject(project);
  const r = p.relations.find((x) => x.id === id);
  if (!r) return p;
  Object.assign(r, patch);
  return p;
}

export function removeRelation(project: Project, id: string): Project {
  const p = cloneProject(project);
  p.relations = p.relations.filter((r) => r.id !== id);
  return p;
}

export function addDrive(project: Project, wheelId: string, initialPhase: string, velocity: string): Project {
  const p = cloneProject(project);
  p.drives.push(makeDrive(wheelId, initialPhase, velocity));
  return p;
}

export function updateDrive(project: Project, id: string, patch: Partial<Project['drives'][number]>): Project {
  const p = cloneProject(project);
  const d = p.drives.find((x) => x.id === id);
  if (!d) return p;
  Object.assign(d, patch);
  return p;
}

export function removeDrive(project: Project, id: string): Project {
  const p = cloneProject(project);
  p.drives = p.drives.filter((d) => d.id !== id);
  return p;
}

export function replaceProject(_project: Project, next: Project): Project {
  return cloneProject(next);
}

export function newId(prefix: string): string {
  return uid(prefix);
}
