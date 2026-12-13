import { describe, expect, it } from "vitest";
import { createClothSim, snapBuffers, N, NV, SIM_KEYS } from "../client/src/terminal/demos/clothSim";

describe("cloth simulation (worker side)", () => {
  it("steps, and answers keys, grabs and cuts with rank-one updates", () => {
    const sim = createClothSim();
    const s0 = sim.handle({ t: "snap" })!;
    expect(s0.x.length).toBe(3 * NV);
    expect(s0.tri && s0.spy).toBeTruthy();
    expect(s0.pins.length).toBe(16); // 4 corners
    expect(s0.st.nnzL).toBeGreaterThan(s0.st.nnzA / 2);

    for (let k = 0; k < 20; k++) sim.handle({ t: "step", dt: 1 / 30, busy: false, lvl: 2 });
    const s1 = sim.handle({ t: "snap" })!;
    expect(s1.st.steps).toBe(20);
    expect(s1.x.every(Number.isFinite)).toBe(true);

    const i = 20 * N + 20;
    sim.handle({ t: "grab", i, g: [0, 1.5, 0] });
    sim.handle({ t: "aim", g: [0.1, 1.6, 0] });
    expect(sim.handle({ t: "step", dt: 1 / 30, busy: true, lvl: 2 })!.st.lastIters).toBe(8);
    sim.handle({ t: "release", cut: true });
    const s2 = sim.handle({ t: "snap" })!;
    expect(s2.st.ups).toBe(1);
    expect(s2.st.downs).toBeGreaterThan(10); // the release and the cut's torn springs
    expect(s2.note).toMatch(/cut/);
    expect(s2.heat!.length).toBeGreaterThan(0);

    for (const k of SIM_KEYS) sim.handle({ t: "key", k });
    const s3 = sim.handle({ t: "snap" })!;
    expect(s3.st.wind).toBe(2);
    expect(s3.st.ordering).toBe("natural");
    expect(s3.st.solver).toBe("explicit");
    expect(s3.st.paused).toBe(true);
    expect(snapBuffers(s3).length).toBeGreaterThanOrEqual(2);
  });
});
