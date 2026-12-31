/** The light of the room: one sun from the upper left, by day and by night. Rule: nothing else shines, so one shadow tells one height. */
import { Color, DirectionalLight, HemisphereLight, type Scene } from "three";
import type { Paint } from "./colours.ts";
import type { View } from "./lens.ts";

export interface Light { paint(p: Paint, night: boolean): void; look(v: View): void }
export function light(scene: Scene): Light {
  const sun = new DirectionalLight(), sky = new HemisphereLight();
  sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0005; sun.shadow.normalBias = 1.4; sun.shadow.radius = 5; scene.add(sun, sun.target, sky);
  return {
    paint(p, night) {
      scene.background = new Color(p.wall); scene.environmentIntensity = night ? 0.3 : 0.45;
      sun.color.set(p.light); sun.intensity = night ? 1.7 : 2.05; sky.color.set("#ffffff"); sky.groundColor.set(p.bench); sky.intensity = night ? 0.5 : 0.7;
    },
    look(v) {
      const mid = v.eye - v.h / 2, r = Math.max(v.w, v.h) * 0.66, c = sun.shadow.camera;
      sun.position.set(-0.42 * v.w, mid + 0.85 * v.h + 200, 1150); sun.target.position.set(0, mid, -100); sun.target.updateMatrixWorld(); sun.updateMatrixWorld();
      c.left = c.bottom = -r; c.right = c.top = r; c.near = 100; c.far = 3600; c.updateProjectionMatrix();
    },
  };
}
