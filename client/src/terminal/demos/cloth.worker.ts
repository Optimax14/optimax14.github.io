// The cloth simulation, off the main thread: steps and rank-one updates run here,
// cloth.ts draws. One message in, at most one snapshot out.
import { createClothSim, snapBuffers, type ClothMsg } from "./clothSim";

const sim = createClothSim();
self.onmessage = (e: MessageEvent<ClothMsg>) => {
  const s = sim.handle(e.data);
  if (s) (self as unknown as Worker).postMessage(s, snapBuffers(s));
};
