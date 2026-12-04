/**
 * 应用外壳：在两种独立模式间切换。
 *  - ideal（理想齿比）：原约束求解 + 有理时间帧模拟；
 *  - backlash（准静态齿隙）：单根有向传动树 + 分段仿射空程演算。
 * 两个仓库各自三/四态分离、各自持久化，互不写对方的数据。
 */
import { BacklashMode } from './components/BacklashMode';
import { IdealMode } from './components/IdealMode';
import { BacklashStoreProvider, useBacklashStore } from './store/backlashStore';
import { StoreProvider, useStore } from './store/store';

function ModeSwitch() {
  const { state, dispatch } = useBacklashStore();
  return (
    <div className="mode-switch">
      <button
        className={state.mode === 'ideal' ? 'primary tiny' : 'tiny'}
        onClick={() => dispatch({ type: 'BL_SET_MODE', mode: 'ideal' })}
      >
        理想齿比模式
      </button>
      <button
        className={state.mode === 'backlash' ? 'primary tiny' : 'tiny'}
        onClick={() => dispatch({ type: 'BL_SET_MODE', mode: 'backlash' })}
      >
        准静态齿隙模式
      </button>
    </div>
  );
}

function Shell() {
  const { state: bl } = useBacklashStore();
  const { state: ideal } = useStore();

  if (!bl.hydrated || !ideal.hydrated) {
    return <div style={{ padding: 24, color: '#8b98a8' }}>正在从 IndexedDB 恢复工程与齿隙快照…</div>;
  }

  return (
    <div>
      <header className="app-header">
        <h1>齿轮传动编排台</h1>
        <ModeSwitch />
        <span className="grow" />
        <span className="sub">
          {bl.mode === 'backlash'
            ? '准静态齿隙：单根有向树 · 分段仿射空程 · 无惯性教具规则，不宣称真实受力'
            : '理想齿比：精确有理约束求解 · 不按画上圆距推断齿形接触'}
        </span>
      </header>
      {bl.mode === 'backlash' ? <BacklashMode /> : <IdealMode />}
    </div>
  );
}

/** 假设两个 StoreProvider 已在外层挂载（测试用，可注入已水合初始态）。 */
export function AppShell() {
  return <Shell />;
}

export function App() {
  return (
    <StoreProvider>
      <BacklashStoreProvider>
        <Shell />
      </BacklashStoreProvider>
    </StoreProvider>
  );
}
