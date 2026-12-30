import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

const MM = 0.001;              // model is in metres
const MAX = 5.63904 * 25.4;    // full opening: 5.63904 in = 143.23 mm
const FIXED_FACE = 0.013763;   // inner face of the fixed jaw
const MOVING_FACE = 0.046287;  // inner face of the sliding jaw as exported
const ZERO_X = 0.016584;       // main scale zero

const $ = (id) => document.getElementById(id);
const viewer = $("viewer");
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(35, 1, 0.001, 20);
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
viewer.appendChild(renderer.domElement);
// An almost uniform studio so the metal is the same shade everywhere
const studio = new THREE.Scene();
const dome = new THREE.SphereGeometry(5, 48, 32);
const pos = dome.attributes.position, shades = [];
for (let i = 0; i < pos.count; i++) {
  const v = 0.99 + 0.09 * (pos.getY(i) / 5); // slightly brighter from above
  shades.push(v, v, v);
}
dome.setAttribute("color", new THREE.Float32BufferAttribute(shades, 3));
studio.add(new THREE.Mesh(dome, new THREE.MeshBasicMaterial({
  vertexColors: true, side: THREE.BackSide, toneMapped: false })));
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(studio, 0.04).texture;

// soft shadow under the calliper, on a very faint backdrop so it can be seen
viewer.style.setProperty("background",
  "radial-gradient(ellipse 80% 55% at 50% 52%, #24272b 0%, #000 100%)", "important");
renderer.domElement.style.filter = "drop-shadow(0 -1px 0 #f4f5f6) drop-shadow(0 2px 0 #5f6368) drop-shadow(0 14px 9px rgba(0,0,0,0.85))";
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;

let slider = null, closedX = 0, opening = 0, zeroError = 0;
let shape = null, object = null, vernier = null;

/* ---------- platinum silver finish ---------- */
// brushed silver steel, body colour #C9CDD1
const steel = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, toneMapped: false });
steel.onBeforeCompile = (shader) => {
  shader.vertexShader = "varying vec3 vW;\n" + shader.vertexShader.replace(
    "#include <project_vertex>",
    "#include <project_vertex>\nvW = (modelMatrix * vec4(transformed, 1.0)).xyz;");
  shader.fragmentShader = `varying vec3 vW;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    // long thin horizontal strokes, faded out when too small to see
    float brush(float lines, float along) {
      vec2 p = vec2(vW.x * along, vW.y * lines), i = floor(p), f = fract(p);
      float n = mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
                    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
      return (n - 0.5) * clamp(1.5 - fwidth(p.y), 0.0, 1.0);
    }
    ` + shader.fragmentShader.replace(
    "#include <color_fragment>",
    `#include <color_fragment>
    vec3 c = vec3(0.753, 0.765, 0.780);
    c += 0.11 * exp(-pow((vW.y - 0.001) / 0.012, 2.0));   // soft shine along the beam
    c += 0.055 * exp(-pow((vW.y + 0.034) / 0.012, 2.0));   // and across the jaws
    c -= 0.11 * smoothstep(-0.008, -0.022, vW.y) * smoothstep(-0.034, -0.020, vW.y);
    c -= 0.14 * smoothstep(-0.040, -0.064, vW.y);
    c += 0.05 * brush(3200.0, 60.0) + 0.02 * brush(1100.0, 20.0);
    vec3 n = normalize(cross(dFdx(vW), dFdy(vW)));
    if (abs(n.z) < 0.7) c *= abs(n.y) > abs(n.x) ? 1.10 : 0.68; // bevel-like edges
    diffuseColor.rgb = pow(clamp(c, 0.0, 1.0), vec3(2.2));`);
};

/* ---------- scales ---------- */
// Draws a strip whose lines and numbers are placed in real millimetres.
function makeStrip(fromMm, toMm, heightMm, draw, plate) {
  const k = 20; // pixels per mm
  const c = document.createElement("canvas");
  c.width = (toMm - fromMm) * k;
  c.height = heightMm * k;
  const g = c.getContext("2d");
  if (plate) { // only the vernier has its own plate
    g.fillStyle = "#eceef0";
    g.fillRect(0, 0, c.width, c.height);
    g.strokeStyle = "#222";
    g.lineWidth = 4;
    g.strokeRect(2, 2, c.width - 4, c.height - 4);
  }
  g.textAlign = "center";
  g.textBaseline = "middle";
  const line = (mm, y1, y2, color = "#000") => {
    g.fillStyle = color;
    g.fillRect((mm - fromMm) * k - 2, y1 * k, 4, (y2 - y1) * k);
  };
  const text = (s, mm, y, size) => {
    g.fillStyle = "#000";
    g.font = `600 ${size * k}px Arial`;
    g.fillText(s, (mm - fromMm) * k, y * k);
  };
  draw(line, text);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry((toMm - fromMm) * MM, heightMm * MM),
    new THREE.MeshBasicMaterial({ map, toneMapped: false, transparent: true, depthWrite: false })
  );
  // place so the strip's local x = 0 is the scale zero
  mesh.geometry.translate(((fromMm + toMm) / 2) * MM, 0, 0);
  return mesh;
}

function addMainScale() {
  // ticks and numbers printed low on the beam
  const main = makeStrip(-4, 170, 11, (line, text) => {
    for (let i = 0; i <= 168; i++) {
      const len = i % 10 === 0 ? 5 : i % 5 === 0 ? 4 : 3;
      line(i, 11 - len, 11, "#000");
      if (i % 10 === 0 && i <= 150) text(String(i), i, 3.2, 3.6);
    }
    text("mm", 157, 3.2, 3);
  });
  main.position.set(ZERO_X, -0.0125, 0.00006); // ticks end at y = -18 mm
  scene.add(main);
}

// The vernier line that lines up with a main scale line
function reading() {
  const units = Math.round((opening + zeroError) / 0.05);
  const main = Math.floor(units / 20);
  return { main, div: units - main * 20, value: units * 0.05 };
}

// Lower lip of the slider. The space above it stays open so the beam shows.
let sliderFace = null;
function addSliderFace() {
  const width = 0.030, height = 0.0082, depth = 0.00201;
  sliderFace = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), steel);
  sliderFace.geometry.translate(FIXED_FACE - ZERO_X + width / 2, -0.018 - height / 2, depth / 2);
  scene.add(sliderFace);
}

function drawVernier() {
  if (vernier) return;
  // 20 divisions over 19 mm gives a least count of 0.05 mm
  vernier = makeStrip(-3, 23, 8, (line, text) => {
    for (let i = 0; i <= 20; i++) {
      line(i * 0.95, 0, i % 2 === 0 ? 3.8 : 2.6, "#000");
      if (i % 2 === 0) text(String(i / 2), i * 0.95, 5.2, 1.7);
    }
    text("0.05 mm", 9.5, 7.1, 1.5);
  });
  vernier.position.set(0, -0.022, 0.00206); // top edge meets the main ticks
  scene.add(vernier);
}

/* ---------- objects ---------- */
const FIELDS = {
  sphere: ["Diameter (mm)"],
  cube: ["Side length (mm)"],
  cylinder: ["Diameter (mm)", "Height (mm)"],
  cuboid: ["Width (mm)", "Height (mm)", "Length (mm)"],
  cone: ["Base diameter (mm)", "Height (mm)"],
  slab: ["Thickness (mm)", "Height (mm)", "Length (mm)"],
  wire: ["Diameter (mm)"]
};

const DEFAULTS = {
  sphere: [20], cube: [20], cylinder: [18, 32], cuboid: [34, 16, 24],
  cone: [24, 30], slab: [8, 46, 60], wire: [2]
};
const COLORS = {
  sphere: 0x2f8cff, cube: 0x2f8cff, cylinder: 0x23b26d, cuboid: 0xf08c1e,
  cone: 0x8b5cf6, slab: 0xe0313a, wire: 0xc87941
};

const num = (id) => THREE.MathUtils.clamp(Number($(id).value) || 1, 0.1, MAX);

function buildObject() {
  if (object) { scene.remove(object); object.geometry.dispose(); object = null; }
  if (!shape) return;
  const a = num("dimA") * MM, b = num("dimB") * MM, c = num("dimC") * MM;
  let geo, height = a;
  if (shape === "sphere") geo = new THREE.SphereGeometry(a / 2, 48, 32);
  else if (shape === "cube") geo = new THREE.BoxGeometry(a, a, a);
  else if (shape === "cylinder") { height = b; geo = new THREE.CylinderGeometry(a / 2, a / 2, b, 48); }
  else if (shape === "cone") { height = b; geo = new THREE.ConeGeometry(a / 2, b, 48); }
  else if (shape === "wire") { height = 0.045; geo = new THREE.CylinderGeometry(a / 2, a / 2, height, 24); }
  else { height = b; geo = new THREE.BoxGeometry(a, b, c); }

  object = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
    color: COLORS[shape], roughness: 0.35, metalness: 0.15
  }));
  if (shape === "cone") object.rotation.z = Math.PI; // wide base sits in the jaws
  // touches the fixed jaw, top just under the beam
  object.position.set(FIXED_FACE + a / 2, -0.026 - height / 2, 0);
  object.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo, 25),
    new THREE.LineBasicMaterial({ color: 0xffffff })));
  scene.add(object);
  $("objectDimensionsSummary").textContent =
    `Held in the jaws. Measured size: ${num("dimA").toFixed(2)} mm`;
  $("measurementAnswer").textContent = `${num("dimA").toFixed(2)} mm`;
}

function selectObject(type) {
  shape = type;
  document.querySelectorAll("[data-shape]").forEach((b) =>
    b.classList.toggle("active", b.dataset.shape === type));
  ["A", "B", "C"].forEach((k, i) => {
    $("field" + k).hidden = !FIELDS[type][i];
    $("label" + k).textContent = FIELDS[type][i] || "";
  });
  ["dimA", "dimB", "dimC"].forEach((id, i) => ($(id).value = DEFAULTS[type][i] || 20));
  $("objectHint").hidden = true;
  $("objectFields").hidden = false;
  $("removeButton").disabled = $("removeObjectButton").disabled = false;
  buildObject();
  moveSlider(num("dimA")); // jaws close onto the object
}

function removeObject() {
  shape = null;
  buildObject();
  document.querySelectorAll("[data-shape]").forEach((b) => b.classList.remove("active"));
  $("objectFields").hidden = true;
  $("objectHint").hidden = false;
  $("removeButton").disabled = $("removeObjectButton").disabled = true;
  moveSlider(opening);
}

/* ---------- movement and reading ---------- */
function moveSlider(mm) {
  const min = shape ? num("dimA") : 0; // jaws cannot pass through the object
  opening = THREE.MathUtils.clamp(Number(mm) || 0, min, MAX);
  if (slider) slider.position.x = closedX + opening * MM;
  $("jawSlider").value = opening;
  $("jawValue").textContent = `${opening.toFixed(2)} mm`;
  $("status").textContent = shape
    ? (opening - min < 0.001 ? "Jaws are gripping the object." : "Jaws are open around the object. Close them to measure.")
    : opening === 0 ? "Jaws fully closed." : opening === MAX ? "Jaws fully open." : "Jaws partly open.";
  update();
}

function update() {
  drawVernier();
  if (sliderFace) sliderFace.position.x = ZERO_X + opening * MM;
  if (vernier) vernier.position.x = ZERO_X + (opening + zeroError) * MM;
  const { main, div, value } = reading();
  const set = (id, t) => ($(id).textContent = t);
  set("msrValue", `${main} mm`);
  set("vcValue", div);
  set("vernierContribution", `${(div * 0.05).toFixed(2)} mm`);
  set("observedValue", `${value.toFixed(2)} mm`);
  set("zeroErrorCalc", `${zeroError.toFixed(2)} mm`);
  set("zeroCorrection", `${(0 - zeroError).toFixed(2)} mm`);
  $("finalReading").innerHTML = `${(value - zeroError).toFixed(2)} <small>mm</small>`;
  set("roundingNote", "Reading taken from the current jaw position.");
  if (!$("scaleInset").hidden) drawInset();
}

function drawInset() {
  const c = $("scaleCanvas"), g = c.getContext("2d");
  const { main, div } = reading();
  const start = opening + zeroError - 2, k = c.width / 23;
  const line = (mm, y1, y2, color) => {
    g.fillStyle = color;
    g.fillRect((mm - start) * k - 1.5, y1, 3, y2 - y1);
  };
  g.fillStyle = "#c9cdd1";
  g.fillRect(0, 0, c.width, c.height);
  g.textAlign = "center";
  g.font = "bold 24px Arial";
  for (let i = Math.floor(start); i <= start + 23; i++) {
    line(i, i % 10 === 0 ? 60 : i % 5 === 0 ? 80 : 100, 150, "#000");
    if (i % 5 === 0) { g.fillStyle = "#000"; g.fillText(i, (i - start) * k, 48); }
  }
  for (let i = 0; i <= 20; i++) {
    const x = opening + zeroError + i * 0.95;
    line(x, 150, i % 2 ? 190 : 215, "#000");
    if (i % 2 === 0) { g.fillStyle = "#000"; g.fillText(i / 2, (x - start) * k, 245); }
  }
  g.fillStyle = "#000";
  g.fillText("mm", c.width - 28, 48);
  g.fillText(`${main} mm + ${div} × 0.05 mm`, c.width / 2, 285);
}

function setZero(v, apply) {
  const safe = THREE.MathUtils.clamp(Number(v) || 0, -5, 5);
  $("zeroSlider").value = safe;
  if (document.activeElement !== $("zeroInput")) $("zeroInput").value = safe.toFixed(2);
  $("zeroValue").textContent = `${safe.toFixed(2)} mm`;
  if (!apply) return;
  zeroError = Math.round(safe / 0.05) * 0.05;
  $("zeroApplyStatus").textContent = `Zero error applied: ${zeroError.toFixed(2)} mm`;
  update();
}

/* ---------- camera ---------- */
function look(x, y, widthMm, heightMm) {
  const t = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const d = Math.max(widthMm * MM / (2 * t * camera.aspect), heightMm * MM / (2 * t));
  controls.target.set(x, y, 0);
  camera.position.set(x, y, d);
  controls.update();
}
const fullView = () => look(0.098, -0.022, 215, 110);
const jawView = () => look(FIXED_FACE + opening * MM / 2 + 0.008, -0.025, Math.max(70, opening + 50), 85);
const zoom = (f) => camera.position.sub(controls.target).multiplyScalar(f).add(controls.target);

new ResizeObserver(() => {
  const w = viewer.clientWidth || 1, h = viewer.clientHeight || 1;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h, false);
  fullView();
}).observe(viewer);

/* ---------- controls ---------- */
const on = (id, type, fn) => $(id).addEventListener(type, fn);
$("jawSlider").max = MAX;
document.querySelector("#jawPanel .range-labels span:last-child").textContent = `${MAX.toFixed(2)} mm`;
["dimA", "dimB", "dimC"].forEach((id) => ($(id).max = MAX));
$("jawSlider").step = "any";
on("jawSlider", "input", (e) => {
  const v = Number(e.target.value);
  moveSlider(v > MAX - 0.05 ? MAX : Math.round(v / 0.05) * 0.05);
});
on("closeJawsButton", "click", () => moveSlider(0));
on("openJawsButton", "click", () => moveSlider(MAX));
on("removeButton", "click", removeObject);
on("removeObjectButton", "click", removeObject);
document.querySelectorAll("[data-shape]").forEach((b) =>
  b.addEventListener("click", () => selectObject(b.dataset.shape)));
["dimA", "dimB", "dimC"].forEach((id) => on(id, "input", () => {
  buildObject();
  if (id === "dimA") moveSlider(num("dimA"));
}));
on("zeroSlider", "input", (e) => setZero(e.target.value));
on("zeroInput", "input", (e) => setZero(e.target.value));
on("applyZeroButton", "click", () => setZero($("zeroInput").value, true));
on("zeroResetButton", "click", () => setZero(0, true));
on("fitButton", "click", fullView);
on("jawsButton", "click", jawView);
on("zoomInButton", "click", () => zoom(0.82));
on("zoomOutButton", "click", () => zoom(1.22));
on("scaleButton", "click", () => { $("scaleInset").hidden = !$("scaleInset").hidden; update(); });
on("closeInsetButton", "click", () => ($("scaleInset").hidden = true));

// show the jaw slider straight away
$("jawPanel").querySelector('.panel-toggle[aria-expanded="false"]')?.click();

/* ---------- model ---------- */
new GLTFLoader().load("./verniercaliper.glb", (gltf) => {
  const root = gltf.scene;
  root.rotation.x = -Math.PI / 2; // face the scale to the front, jaws down
  root.traverse((n) => {
    if (n.isMesh) n.material = steel;
    // the loader turns spaces in names into underscores
    if (!slider && /part[ _]?2/i.test(n.name)) slider = n;
  });
  scene.add(root);
  if (!slider) { $("status").textContent = "Sliding jaw not found in the model."; return; }
  closedX = slider.position.x - (MOVING_FACE - FIXED_FACE);
  addMainScale();
  addSliderFace();
  moveSlider(opening);
  fullView();
}, undefined, () => {
  $("status").textContent = "Could not load verniercaliper.glb. Keep it beside index.html and run a local server.";
});

update();
renderer.setAnimationLoop(() => { controls.update(); renderer.render(scene, camera); });
