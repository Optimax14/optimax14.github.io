import { runInTerminal } from "./bus";

const ROW: [string, string, string][] = [
  ["solvers", "cloth", "tear it; the factor updates in place"],
  ["solvers", "nd knot", "nested dissection, in 3D"],
  ["solvers", "paths", "shortest paths as sparse LU"],
  ["control", "fleet", "96 vehicles, planned as teams"],
  ["control", "sheaf", "agents on a cellular sheaf"],
  ["robots", "armor", "a robot that walks on its arm"],
];

/** The demos as a row of cards under the terminal. */
export default function RunChipRow() {
  return (
    <div className="t-row" role="group" aria-label="Demos">
      {ROW.map(([group, cmd, text]) => (
        <button key={cmd} className="t-row-item" onClick={() => runInTerminal(cmd)} data-track="demo_card">
          <span className="t-row-group mono">{group}</span>
          <span className="t-row-cmd mono">
            <span aria-hidden="true">›</span> {cmd}
          </span>
          <span className="t-row-text">{text}</span>
        </button>
      ))}
    </div>
  );
}
