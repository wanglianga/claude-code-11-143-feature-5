/**
 * React 层冒烟：用 renderToString 在 Node 下真实渲染整棵组件树，
 * 验证两种模式的求解/演算结论都能正确到达界面（无需浏览器环境）。
 */
import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { createInitialState, storeReducer, StoreProvider } from './store/store';
import {
  BacklashStoreProvider,
  backlashReducer,
  createBacklashInitialState,
} from './store/backlashStore';
import { AppShell } from './App';
import {
  presetClosureImpossible,
  presetClosureStaticOnly,
  presetDemoChain,
  presetLongChain,
} from './engine/presets';
import { presetBacklashSingle, presetBacklashTwoLevel } from './engine/backlashPresets';

function idealStateFor(project: ReturnType<typeof presetDemoChain>) {
  let s = createInitialState();
  s = storeReducer(s, { type: 'DRAFT_REPLACE', project });
  s = storeReducer(s, { type: 'APPLY' });
  return { ...s, hydrated: true };
}

function backlashStateFor(ran: boolean, twoLevel = false) {
  const preset = twoLevel ? presetBacklashTwoLevel() : presetBacklashSingle();
  let s = createBacklashInitialState();
  s = backlashReducer(s, { type: 'BL_DRAFT_TREE', tree: preset.tree });
  s = backlashReducer(s, { type: 'BL_DRAFT_INITIAL', initial: preset.initial });
  s = backlashReducer(s, { type: 'BL_DRAFT_HISTORY', history: preset.history });
  s = backlashReducer(s, { type: 'BL_APPLY' });
  if (ran) s = backlashReducer(s, { type: 'BL_RUN' });
  return { ...s, hydrated: true, mode: 'backlash' as const };
}

function render(idealState: ReturnType<typeof createInitialState>, blState: ReturnType<typeof createBacklashInitialState>) {
  return renderToString(
    <StoreProvider initialState={idealState}>
      <BacklashStoreProvider initialState={blState}>
        <AppShell />
      </BacklashStoreProvider>
    </StoreProvider>,
  ).replace(/<!--.*?-->/g, '');
}

const hydratedIdealEmpty = { ...createInitialState(), hydrated: true };
const hydratedBlEmpty = { ...createBacklashInitialState(), hydrated: true };

describe('理想齿比模式渲染冒烟（回归保护）', () => {
  it('演示链：界面出现 B=-1/2、C=-2 与具备启动资格', () => {
    const html = render(idealStateFor(presetDemoChain()), { ...hydratedBlEmpty, mode: 'ideal' });
    expect(html).toContain('齿轮传动编排台');
    expect(html).toContain('-1/2');
    expect(html).toContain('-2');
    expect(html).toContain('具备启动资格');
  });

  it('完全无解闭环：冲突展示且采用被整次拒绝', () => {
    const html = render(idealStateFor(presetClosureImpossible()), { ...hydratedBlEmpty, mode: 'ideal' });
    expect(html).toContain('整次拒绝');
    expect(html).toContain('常数矛盾');
  });

  it('长链孤轮：界面明确提示未约束自由量', () => {
    const html = render(idealStateFor(presetLongChain()), { ...hydratedBlEmpty, mode: 'ideal' });
    expect(html).toContain('未约束自由量');
    expect(html).toContain('wG');
  });

  it('仅能静止闭环：界面标注闭环锁死', () => {
    const html = render(idealStateFor(presetClosureStaticOnly()), { ...hydratedBlEmpty, mode: 'ideal' });
    expect(html).toContain('闭环锁死');
  });

  it('启动模拟后渲染有理帧表，且快照与草稿隔离', () => {
    let s = idealStateFor(presetDemoChain());
    s = storeReducer(s, { type: 'SIM_START', stepText: '1/2' });
    s = storeReducer(s, { type: 'SIM_TICK' });
    s = storeReducer(s, { type: 'SIM_TICK' });
    const html = render(s, { ...hydratedBlEmpty, mode: 'ideal' });
    expect(html).toContain('帧表');
    expect(html).toContain('-2 / 0');
    expect(html).toContain('启动快照');
  });
});

describe('准静态齿隙模式渲染冒烟', () => {
  it('模式切换入口与齿隙编辑要素可见', () => {
    const html = render(hydratedIdealEmpty, { ...hydratedBlEmpty, mode: 'backlash' });
    expect(html).toContain('准静态齿隙模式');
    expect(html).toContain('父连接');
    expect(html).toContain('初接触状态');
    expect(html).toContain('驱动历史');
  });

  it('题目算例演算后：事件表出现子角 -1/5、接触侧与叠图', () => {
    const html = render(hydratedIdealEmpty, backlashStateFor(true));
    expect(html).toContain('准静态齿隙演算');
    expect(html).toContain('-1/5'); // 子在 t=1、t=2 的角
    expect(html).toContain('贴上界');
    expect(html).toContain('贴下界');
    expect(html).toContain('映射断点');
    expect(html).toContain('连接访问');
  });

  it('两级齿隙：末轮事件角 1/10 与逐边游隙列均渲染', () => {
    const html = render(hydratedIdealEmpty, backlashStateFor(true, true));
    expect(html).toContain('1/10');
    expect(html).toContain('事件表');
  });

  it('未演算时提示先采用并演算，不渲染事件表', () => {
    const html = render(hydratedIdealEmpty, backlashStateFor(false));
    expect(html).toContain('尚未演算');
    expect(html).not.toContain('事件表（');
  });
});
