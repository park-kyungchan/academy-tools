/**
 * How a marble is drawn. Rule: a marble is an exact circle on the page, so its number stands in its middle; it bears the picture of a ball
 * of glass, and a ball that only the lamp sees throws its shadow. All marbles of the room are one drawing, however many there are.
 */
import {
  BufferAttribute, CanvasTexture, Color, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, InstancedMesh, LinearFilter, Matrix4, Mesh, MeshBasicMaterial, ShaderMaterial, SphereGeometry, SRGBColorSpace,
  type Scene, type Texture,
} from "three";

const MOST = 2400;
const VERTEX = `attribute vec4 place; attribute vec4 tint; attribute vec4 ring; attribute float deep; varying vec2 vP; varying vec4 vT; varying vec4 vR;
  void main(){ vP = position.xy * 1.3; vT = tint; vR = ring; gl_Position = projectionMatrix * viewMatrix * vec4(place.x + vP.x * place.z, place.y + vP.y * place.z, deep, 1.); }`;
/** Glass shows the room behind it upside down, gathers the window's light at its foot, and keeps its middle calm for the number. tint.a: how milky it is. */
const FRAGMENT = `uniform sampler2D room; uniform float night; varying vec2 vP; varying vec4 vT; varying vec4 vR;
  vec3 look(vec3 d){ d = normalize(d); return texture2D(room, vec2(atan(d.z, d.x) / 6.28319 + .5, asin(clamp(d.y, -1., 1.)) / 3.14159 + .5)).rgb; }
  void main(){
    float d = length(vP), aa = fwidth(d) * 1.2, inside = 1. - smoothstep(1. - aa, 1. + aa * .4, d);
    float d2 = min(d * d, 1.), z = sqrt(1. - d2); vec3 n = vec3(vP, z);
    float calm = 1. - smoothstep(.4, .82, d);
    vec3 glass = vT.rgb * mix(.5 + .72 * dot(look(vec3(-vP * 1.25, -.5 - z)), vec3(.3333)), 1.02, calm * .8);
    glass += (vT.rgb * .55 + .06) * smoothstep(.25, 1., dot(vP, vec2(.42, -.9))) * (1. - calm * .7);
    glass *= 1. - .6 * smoothstep(.76, 1., d);
    vec3 milk = vT.rgb * (.6 + .32 * z + .22 * dot(n, vec3(-.45, .75, .48)));
    vec3 c = mix(glass, milk, vT.a);
    c = mix(c, look(reflect(vec3(0., 0., -1.), n)), .04 + mix(.55, .12, vT.a) * pow(1. - z, 3.5));
    vec2 h = mat2(.88, .47, -.47, .88) * (vP - vec2(-.5, .62)); h /= vec2(.24, .1);
    c += vec3(1., .98, .94) * exp(-dot(h, h) * 1.6) * mix(1., .4, vT.a);
    vec2 q = (vP - vec2(.5, -.62)) / vec2(.2, .09); c += (vT.rgb + .25) * .5 * exp(-dot(q, q) * 1.2) * (1. - vT.a);
    float band = smoothstep(1.03 - aa, 1.03 + aa, d) * (1. - smoothstep(1.2 - aa, 1.2 + aa, d)) * vR.a, a = max(inside, band) ;
    if (a < .01) discard;
    gl_FragColor = vec4(mix(vR.rgb, c * mix(1., .88, night), inside), a);
    #include <colorspace_fragment>
  }`;

export interface Marbles {
  begin(): void;
  /** `milk`: 0 clear glass, 1 porcelain. `ring`: a colour round it, "" for none. */
  add(at: readonly [number, number, number], r: number, colour: string, milk: number, ring: string): void;
  end(): void;
  night(on: boolean): void; drop(): void;
}
export function marbles(scene: Scene): Marbles {
  const shape = new InstancedBufferGeometry(); shape.setAttribute("position", new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0]), 3)); shape.setIndex([0, 1, 2, 2, 1, 3]);
  const per = { place: new Float32Array(MOST * 4), tint: new Float32Array(MOST * 4), ring: new Float32Array(MOST * 4), deep: new Float32Array(MOST) };
  for (const [k, a] of Object.entries(per)) shape.setAttribute(k, new InstancedBufferAttribute(a, k === "deep" ? 1 : 4).setUsage(DynamicDrawUsage));
  const seen = roomPicture(), material = new ShaderMaterial({ vertexShader: VERTEX, fragmentShader: FRAGMENT, uniforms: { room: { value: seen }, night: { value: 0 } }, transparent: true, depthWrite: false });
  const drawn = new Mesh(shape, material), dark = new InstancedMesh(new SphereGeometry(0.94, 14, 10), new MeshBasicMaterial({ colorWrite: false, depthWrite: false }), MOST);
  drawn.frustumCulled = dark.frustumCulled = false; drawn.renderOrder = 5; dark.castShadow = true; scene.add(drawn, dark);
  const at = new Matrix4(), known = new Map<string, Color>(), colour = (c: string): Color => { let x = known.get(c); if (!x) { x = new Color(c); known.set(c, x); } return x; };
  let n = 0;
  return {
    begin() { n = 0; },
    add([x, y, z], r, c, milk, ring) {
      if (n >= MOST) return;
      const t = colour(c), q = colour(ring || c);
      per.place.set([x, y, r, 1], n * 4); per.tint.set([t.r, t.g, t.b, milk], n * 4); per.ring.set([q.r, q.g, q.b, ring ? 1 : 0], n * 4); per.deep[n] = z;
      at.makeScale(r, r, r).setPosition(x, y, z - r * 0.9); dark.setMatrixAt(n, at); n++;
    },
    end() { shape.instanceCount = dark.count = n; for (const k of Object.keys(per)) (shape.getAttribute(k) as BufferAttribute).needsUpdate = true; dark.instanceMatrix.needsUpdate = true; },
    night(on) { material.uniforms["night"]!.value = on ? 1 : 0; },
    drop() { shape.dispose(); material.dispose(); seen.dispose(); dark.dispose(); },
  };
}

/** What glass sees: a pale room with a tall window at the left. */
function roomPicture(): Texture {
  const c = document.createElement("canvas"); c.width = 256; c.height = 128;
  const g = c.getContext("2d")!, sky = g.createLinearGradient(0, 0, 0, 128);
  for (const [at, colour] of [[0, "#fbfcfc"], [0.42, "#dee2e2"], [0.55, "#b7b0a2"], [1, "#7f786a"]] as const) sky.addColorStop(at, colour);
  g.fillStyle = sky; g.fillRect(0, 0, 256, 128); g.fillStyle = "#6f6e68"; g.fillRect(196, 14, 46, 44);
  g.fillStyle = "#ffffff"; for (const [x, y] of [[199, 17], [221, 17], [199, 38], [221, 38]] as const) g.fillRect(x, y, 18, 18);
  g.fillStyle = "#edf1f1"; g.fillRect(20, 6, 60, 22);
  const t = new CanvasTexture(c); t.colorSpace = SRGBColorSpace; t.generateMipmaps = false; t.minFilter = LinearFilter; return t;
}
