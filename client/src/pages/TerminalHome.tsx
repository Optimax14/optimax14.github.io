import SocialLinks from "@/components/SocialLinks";
import Terminal from "@/terminal/Terminal";
import RunChipRow from "@/terminal/RunChipRow";
import { profile } from "@/data/research";
import PlainHome from "./PlainHome";

export default function TerminalHome({ onPlain }: { onPlain: () => void }) {
  const hero = (
    <section className="stage">
      <div className="stage-inner wrap">
        <header className="stage-head">
          <div>
            <p className="stage-kicker mono">Ph.D. student · University of Florida · GATAS Lab</p>
            <h1>Itay Kadosh</h1>
            <p className="stage-lede">
              I build GPU sparse solvers, and the robots and fleets they make fast. Type below,
              ask a question in plain English, or pick a demo.
            </p>
          </div>
          <div className="stage-side">
            <p className="stage-looking">
              <span className="dot" aria-hidden="true" /> Open to Summer 2027 research internships
            </p>
            <p className="stage-links">
              <SocialLinks withCv />
            </p>
          </div>
        </header>
        <Terminal onPlain={onPlain} bare className="stage-term" />
        <RunChipRow />
      </div>
    </section>
  );
  return <PlainHome hero={hero} />;
}
