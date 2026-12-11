import { useMode } from "@/lib/mode";
import { runInTerminal } from "./bus";

/** A small "run in terminal" button, shown only in terminal mode. */
export default function RunChip({ cmd, label }: { cmd: string; label?: string }) {
  const { mode } = useMode();
  if (mode !== "terminal") return null;
  return (
    <button className="run-chip" onClick={() => runInTerminal(cmd)} data-track="run_chip" title={`run “${cmd}” in the terminal`}>
      <span aria-hidden="true">›_</span> {label ?? cmd}
    </button>
  );
}
