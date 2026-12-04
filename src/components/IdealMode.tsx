/**
 * 理想齿比模式（原有功能）：约束求解 + 有理时间帧模拟，三态分离。
 * 从 App 抽离，App 只负责模式切换外壳。
 */
import { GearCanvas } from './GearCanvas';
import { EditorPanel } from './EditorPanel';
import { QualificationPanel } from './QualificationPanel';
import { SimulationPanel } from './SimulationPanel';
import { useStore } from '../store/store';

export function IdealMode() {
  const { state, dispatch } = useStore();
  const sim = state.sim;
  const canvasProject = sim ? sim.snapshot.project : state.draft;
  const canvasSolution = sim ? sim.snapshot.solution : state.preview;
  const lastFrame = sim?.frames[sim.frames.length - 1] ?? null;
  const backSet = new Set(canvasSolution.backRelationIds);

  return (
    <div className="layout">
      <div>
        <EditorPanel />
      </div>

      <div>
        <div className="canvas-wrap">
          <GearCanvas
            project={canvasProject}
            solution={canvasSolution}
            frameAngles={lastFrame?.angles}
            backRelationIds={backSet}
            selectedWheelId={state.selectedWheelId}
            onSelect={(id) => dispatch({ type: 'SELECT', wheelId: id })}
          />
          <div className="disclaimer">
            示意说明：圆半径只按齿数做视觉缩放，圆心距离不参与任何啮合判定；角度以不回绕圈数存储，
            仅屏幕显示时对 1 取余。外啮合反向、内啮合同向、刚性同轴 1:1，相位常数 b 为有理数。
          </div>
        </div>
        <SimulationPanel />
      </div>

      <div>
        <QualificationPanel />
      </div>
    </div>
  );
}
