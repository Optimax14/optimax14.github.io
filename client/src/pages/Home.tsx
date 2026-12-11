import { lazy, Suspense } from "react";
import { useMode } from "@/lib/mode";
import PlainHome from "./PlainHome";

const TerminalHome = lazy(() => import("./TerminalHome"));

export default function Home() {
  const { mode, setMode } = useMode();
  if (mode === "terminal")
    return (
      <Suspense fallback={<div className="t-home-loading" />}>
        <TerminalHome onPlain={() => setMode("plain")} />
      </Suspense>
    );
  return <PlainHome />;
}
