import { describe, expect, it } from 'vitest';
import { Fraction } from './fraction';
import {
  frameTableToDto,
  projectToJson,
  reviveFrameTable,
  validateProjectShape,
} from './serialize';
import { presetDemoChain, presetClosureImpossible } from './presets';
import { solveProject } from './solver';
import { makeFrame, advanceFrame } from './simulation';

describe('工程 JSON 形态校验', () => {
  it('合法工程通过', () => {
    const v = validateProjectShape(JSON.parse(projectToJson(presetDemoChain())));
    expect(v.ok).toBe(true);
  });
  it('齿数非正整数、缺数组、重复编号被拒', () => {
    const bad = presetDemoChain();
    bad.wheels[0]!.teeth = 0;
    expect(validateProjectShape(bad).ok).toBe(false);
    expect(validateProjectShape({ wheels: [] }).ok).toBe(false);
    const dup = presetDemoChain();
    dup.wheels[1]!.id = dup.wheels[0]!.id;
    const v = validateProjectShape(dup);
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.errors.join()).toContain('轮编号重复');
  });
});

describe('帧表 DTO 重读复算', () => {
  it('落盘 DTO 可恢复，且恢复结果与原帧逐值相等', () => {
    const project = presetDemoChain();
    const solution = solveProject(project);
    let frame = makeFrame(0, Fraction.ZERO, solution.motions);
    const frames = [frame];
    for (let i = 0; i < 3; i++) {
      frame = advanceFrame(frame, Fraction.parse('1/3'), solution.motions);
      frames.push(frame);
    }
    const dto = frameTableToDto({ snapshot: { project, solution, step: '1/3', startedAt: 't' }, frames });
    const revived = reviveFrameTable(dto);
    expect(revived.ok).toBe(true);
    if (revived.ok) {
      expect(revived.table.frames).toHaveLength(4);
      expect(revived.table.frames[3]!.angles['wC']!.eq(Fraction.parse('-2'))).toBe(true);
      expect(revived.table.frames[2]!.wrappedAngles['wB']).toBe(
        frames[2]!.wrappedAngles['wB'],
      );
    }
  });

  it('工程本身无解时帧表拒绝恢复', () => {
    const project = presetClosureImpossible();
    const dto = {
      format: 'gear-frame-table/v1',
      snapshot: { project, step: '1', startedAt: 't' },
      frames: [],
    };
    expect(reviveFrameTable(dto).ok).toBe(false);
  });

  it('篡改屏幕角（对 1 取余值）被复算捕获', () => {
    const project = presetDemoChain();
    const solution = solveProject(project);
    const frame = makeFrame(1, Fraction.parse('1/2'), solution.motions);
    const dto = frameTableToDto({
      snapshot: { project, solution, step: '1/2', startedAt: 't' },
      frames: [frame],
    });
    dto.frames[0]!.wrappedAngles['wB'] = '1/999';
    const verdict = reviveFrameTable(dto);
    expect(verdict.ok).toBe(false);
    if (!verdict.ok) expect(verdict.errors.join()).toContain('屏幕角');
  });
});
