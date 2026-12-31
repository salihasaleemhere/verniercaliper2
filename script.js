
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

const MM = 0.001;              // model is in metres
const MAX = 5.63904 * 25.4;    // full opening: 5.63904 in = 143.23 mm
const FIXED_FACE = 0.013763;   // inner face of the fixed jaw
const MOVING_FACE = 0.046287;  // inner face of the sliding jaw as exported
const ZERO_X = 0.016584;       // main scale zero

const ZERO_LIMIT = 50;         // widest zero error, mm
const snap = (v) => Math.round(v / 0.05) * 0.05;
const $ = (id) => document.getElementById(id);
const viewer = $("viewer");

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(35, 1, 0.001, 20);
const renderer = new THREE.WebGLRenderer({
  antialias: true,
  alpha: true
});

renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
viewer.appendChild(renderer.domElement);

// Almost uniform studio environment for the silver metal
const studio = new THREE.Scene();
const dome = new THREE.SphereGeometry(5, 48, 32);
const pos = dome.attributes.position;
const shades = [];

for (let i = 0; i < pos.count; i++) {
  const v = 0.99 + 0.09 * (pos.getY(i) / 5);
  shades.push(v, v, v);
}

dome.setAttribute(
  "color",
  new THREE.Float32BufferAttribute(shades, 3)
);

studio.add(
  new THREE.Mesh(
    dome,
    new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.BackSide,
      toneMapped: false
    })
  )
);

scene.environment =
  new THREE.PMREMGenerator(renderer).fromScene(studio, 0.04).texture;

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;

let slider = null;
let closedX = 0;
let opening = 0;
let zeroError = 0;

let shape = null;
let object = null;
let vernier = null;


/* ---------- platinum silver finish ---------- */

// Smooth platinum-silver steel.
// No procedural dots, noise or artificial brushed patterns.
// Same material is applied to the complete caliper model.

const steel = new THREE.MeshPhysicalMaterial({
  color: 0xC9CDD1,
  metalness: 0.58,
  roughness: 0.24,
  clearcoat: 0.32,
  clearcoatRoughness: 0.22,
  envMapIntensity: 1.0,
  side: THREE.DoubleSide
});


/* ---------- scales ---------- */

// Draws a strip whose lines and numbers are placed in real millimetres.

function makeStrip(fromMm, toMm, heightMm, draw, plate, k = 20) {
  const c = document.createElement("canvas");

  c.width = (toMm - fromMm) * k;
  c.height = heightMm * k;

  const g = c.getContext("2d");

  if (plate) {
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
    g.fillRect(
      (mm - fromMm) * k - 2,
      y1 * k,
      4,
      (y2 - y1) * k
    );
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
    new THREE.PlaneGeometry(
      (toMm - fromMm) * MM,
      heightMm * MM
    ),
    new THREE.MeshBasicMaterial({
      map,
      toneMapped: false,
      transparent: true,
      depthWrite: false
    })
  );

  // Place so the strip's local x = 0 is the scale zero
  mesh.geometry.translate(
    ((fromMm + toMm) / 2) * MM,
    0,
    0
  );

  return mesh;
}

let main = null;

const clip = [
  new THREE.Plane(new THREE.Vector3(1, 0, 0), 0),
  new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0)
];

renderer.localClippingEnabled = true;


// Zero error slides the main scale zero,
// so the vernier stays on the slider.

function placeMainScale() {
  const zero = ZERO_X - zeroError * MM;

  if (main) {
    main.position.x = zero;
  }

  clip[0].constant =
    -(zeroError < 0 ? 0.001 : Math.max(0.001, zero - 0.0025));

  clip[1].constant =
    Math.min(
      0.187,
      zero + (Math.max(150, MAX + zeroError) + 16) * MM
    );
}


function addMainScale() {
  // Ticks and numbers printed low on the beam

  main = makeStrip(-54, 204, 11, (line, text) => {
    for (let i = -50; i <= 200; i++) {
      const len =
        i % 10 === 0 ? 5 :
        i % 5 === 0 ? 4 : 3;

      line(i, 11 - len, 11, "#000");

      if (i % 10 === 0 && i !== 160) {
        text(String(i), i, 3.2, 3.6);
      }
    }

    text("mm", 160, 3.2, 3);
  }, false, 15);

  main.material.clippingPlanes = clip;

  main.position.set(
    ZERO_X,
    -0.0125,
    0.00006
  );

  scene.add(main);
}


// The vernier line that lines up with a main scale line

function reading() {
  const units = Math.round((opening + zeroError) / 0.05);
  const main = Math.floor(units / 20);

  return {
    main,
    div: units - main * 20,
    value: units * 0.05
  };
}


function drawVernier() {
  if (vernier) return;

  // 20 divisions over 19 mm gives a least count of 0.05 mm

  vernier = makeStrip(-3, 28, 8, (line, text) => {
    for (let i = 0; i <= 20; i++) {
      line(
        i * 0.95,
        0,
        i % 2 === 0 ? 3.8 : 2.6,
        "#000"
      );

      if (i % 2 === 0) {
        text(String(i / 2), i * 0.95, 5.2, 1.7);
      }
    }

    text("0.05 mm", 23.7, 5.2, 1.5);
  });

  vernier.position.set(
    0,
    -0.022,
    0.00206
  );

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
  sphere: [20],
  cube: [20],
  cylinder: [18, 32],
  cuboid: [34, 16, 24],
  cone: [24, 30],
  slab: [8, 46, 60],
  wire: [2]
};


// Rainbow colours painted across the shape

function rainbow(geo) {
  geo.computeBoundingBox();

  const { min, max } = geo.boundingBox;
  const p = geo.attributes.position;
  const colors = [];
  const c = new THREE.Color();

  for (let i = 0; i < p.count; i++) {
    const t = (
      (p.getX(i) - min.x) / (max.x - min.x) +
      (p.getY(i) - min.y) / (max.y - min.y)
    ) / 2;

    c.setHSL(t * 0.83, 1, 0.52, THREE.SRGBColorSpace);

    colors.push(c.r, c.g, c.b);
  }

  geo.setAttribute(
    "color",
    new THREE.Float32BufferAttribute(colors, 3)
  );

  return geo;
}


const num = (id) =>
  THREE.MathUtils.clamp(
    Number($(id).value) || 1,
    0.1,
    MAX
  );


function buildObject() {
  if (object) {
    scene.remove(object);
    object.geometry.dispose();
    object = null;
  }

  if (!shape) return;

  const a = num("dimA") * MM;
  const b = num("dimB") * MM;
  const c = num("dimC") * MM;

  let geo;
  let height = a;

  if (shape === "sphere") {
    geo = new THREE.SphereGeometry(a / 2, 48, 32);
  }

  else if (shape === "cube") {
    geo = new THREE.BoxGeometry(a, a, a, 12, 12, 12);
  }

  else if (shape === "cylinder") {
    height = b;
    geo = new THREE.CylinderGeometry(a / 2, a / 2, b, 48, 16);
  }

  else if (shape === "cone") {
    height = b;
    geo = new THREE.ConeGeometry(a / 2, b, 48, 16);
  }

  else if (shape === "wire") {
    height = 0.045;
    geo = new THREE.CylinderGeometry(a / 2, a / 2, height, 24);
  }

  else {
    height = b;
    geo = new THREE.BoxGeometry(a, b, c, 12, 12, 12);
  }

  object = new THREE.Mesh(
    rainbow(geo),
    new THREE.MeshPhysicalMaterial({
      vertexColors: true,
      metalness: 0.35,
      roughness: 0.12,
      clearcoat: 1,
      clearcoatRoughness: 0.05
    })
  );

  if (shape === "cone") {
    object.rotation.z = Math.PI;
  }

  object.rotation.x = 0.5;

  // Touches the fixed jaw, top just under the beam

  object.position.set(
    FIXED_FACE + a / 2,
    -0.028 - height / 2 -
      (shape === "cuboid" || shape === "slab" ? c * 0.2 : 0),
    0.002
  );

  object.add(
    new THREE.LineSegments(
      new THREE.EdgesGeometry(geo, 25),
      new THREE.LineBasicMaterial({ color: 0xffffff })
    )
  );

  scene.add(object);

  $("objectDimensionsSummary").textContent =
    `Held in the jaws. Measured size: ${num("dimA").toFixed(2)} mm`;

  $("measurementAnswer").textContent =
    `${num("dimA").toFixed(2)} mm`;
}


function selectObject(type) {
  shape = type;

  document.querySelectorAll("[data-shape]").forEach((b) =>
    b.classList.toggle("active", b.dataset.shape === type)
  );

  ["A", "B", "C"].forEach((k, i) => {
    $("field" + k).hidden = !FIELDS[type][i];
    $("label" + k).textContent = FIELDS[type][i] || "";
  });

  ["dimA", "dimB", "dimC"].forEach((id, i) => {
    $(id).value = DEFAULTS[type][i] || 20;
  });

  $("objectHint").hidden = true;
  $("objectFields").hidden = false;

  $("removeButton").disabled =
    $("removeObjectButton").disabled = false;

  buildObject();
  moveSlider(num("dimA"));
}


function removeObject() {
  shape = null;

  buildObject();

  document.querySelectorAll("[data-shape]").forEach((b) =>
    b.classList.remove("active")
  );

  $("objectFields").hidden = true;
  $("objectHint").hidden = false;

  $("removeButton").disabled =
    $("removeObjectButton").disabled = true;

  moveSlider(opening);
}


/* ---------- movement and reading ---------- */

function moveSlider(mm) {
  const min = shape ? num("dimA") : 0;

  opening = THREE.MathUtils.clamp(
    snap(Number(mm) || 0),
    min,
    MAX
  );

  if (slider) {
    slider.position.x = closedX + opening * MM;
  }

  $("jawSlider").value = opening;

  if (document.activeElement !== $("jawValue")) {
    $("jawValue").value = opening.toFixed(2);
  }

  $("status").textContent = shape
    ? (
        opening - min < 0.001
          ? "Jaws are gripping the object."
          : "Jaws are open around the object. Close them to measure."
      )
    : (
        opening === 0
          ? "Jaws fully closed."
          : opening === MAX
            ? "Jaws fully open."
            : "Jaws partly open."
      );

  update();
}


function update() {
  drawVernier();

  if (vernier) {
    vernier.position.x = ZERO_X + opening * MM;
  }

  placeMainScale();

  const { main, div, value } = reading();

  const set = (id, t) => {
    $(id).textContent = t;
  };

  set("msrValue", `${main} mm`);
  set("vcValue", div);

  set(
    "vernierContribution",
    `${(div * 0.05).toFixed(2)} mm`
  );

  set("observedValue", `${value.toFixed(2)} mm`);
  set("zeroErrorCalc", `${zeroError.toFixed(2)} mm`);

  set(
    "zeroCorrection",
    `${(0 - zeroError).toFixed(2)} mm`
  );

  $("finalReading").innerHTML =
    `${(value - zeroError).toFixed(2)} <small>mm</small>`;

  set(
    "roundingNote",
    "Reading taken from the current jaw position."
  );

  if (!$("scaleInset").hidden) {
    drawInset();
  }
}


function drawInset() {
  const c = $("scaleCanvas");
  const g = c.getContext("2d");

  const { main, div } = reading();
  const start = opening + zeroError - 2;
  const k = c.width / 23;

  const line = (mm, y1, y2, color) => {
    g.fillStyle = color;
    g.fillRect(
      (mm - start) * k - 1.5,
      y1,
      3,
      y2 - y1
    );
  };

  g.fillStyle = "#c9cdd1";
  g.fillRect(0, 0, c.width, c.height);

  g.textAlign = "center";
  g.font = "bold 24px Arial";

  for (let i = Math.floor(start); i <= start + 23; i++) {
    line(
      i,
      i % 10 === 0 ? 60 : i % 5 === 0 ? 80 : 100,
      150,
      "#000"
    );

    if (i % 5 === 0) {
      g.fillStyle = "#000";
      g.fillText(i, (i - start) * k, 48);
    }
  }

  for (let i = 0; i <= 20; i++) {
    const x = opening + zeroError + i * 0.95;

    line(
      x,
      150,
      i % 2 ? 190 : 215,
      "#000"
    );

    if (i % 2 === 0) {
      g.fillStyle = "#000";
      g.fillText(
        i / 2,
        (x - start) * k,
        245
      );
    }
  }

  g.fillStyle = "#000";

  g.fillText("mm", c.width - 28, 48);

  g.fillText(
    `${main} mm + ${div} × 0.05 mm`,
    c.width / 2,
    285
  );
}


function setZero(v, apply) {
  const safe = THREE.MathUtils.clamp(
    Number(v) || 0,
    -ZERO_LIMIT,
    ZERO_LIMIT
  );

  $("zeroSlider").value = safe;

  if (document.activeElement !== $("zeroInput")) {
    $("zeroInput").value = safe.toFixed(2);
  }

  if (document.activeElement !== $("zeroValue")) {
    $("zeroValue").value = safe.toFixed(2);
  }

  if (!apply) return;

  zeroError = snap(safe);

  $("zeroApplyStatus").textContent =
    `Zero error applied: ${zeroError.toFixed(2)} mm`;

  update();
}


/* ---------- camera ---------- */

function look(x, y, widthMm, heightMm) {
  const t = Math.tan(
    THREE.MathUtils.degToRad(camera.fov / 2)
  );

  const d = Math.max(
    widthMm * MM / (2 * t * camera.aspect),
    heightMm * MM / (2 * t)
  );

  controls.target.set(x, y, 0);
  camera.position.set(x, y, d);
  controls.update();
}


const fullView = () =>
  look(0.098, -0.022, 215, 110);

const jawView = () =>
  look(
    FIXED_FACE + opening * MM / 2 + 0.008,
    -0.025,
    Math.max(70, opening + 50),
    85
  );

const zoom = (f) =>
  camera.position
    .sub(controls.target)
    .multiplyScalar(f)
    .add(controls.target);


new ResizeObserver(() => {
  const w = viewer.clientWidth || 1;
  const h = viewer.clientHeight || 1;

  camera.aspect = w / h;
  camera.updateProjectionMatrix();

  renderer.setSize(w, h, false);

  fullView();
}).observe(viewer);


/* ---------- controls ---------- */

const on = (id, type, fn) =>
  $(id).addEventListener(type, fn);

$("jawSlider").max = MAX;

document.querySelector(
  "#jawPanel .range-labels span:last-child"
).textContent = `${MAX.toFixed(2)} mm`;

["dimA", "dimB", "dimC"].forEach((id) => {
  $(id).max = MAX;
});

$("jawSlider").step = "any";

on("jawSlider", "input", (e) => {
  const v = Number(e.target.value);

  moveSlider(v > MAX - 0.05 ? MAX : v);
});

on("closeJawsButton", "click", () => moveSlider(0));
on("openJawsButton", "click", () => moveSlider(MAX));

on("removeButton", "click", removeObject);
on("removeObjectButton", "click", removeObject);

document.querySelectorAll("[data-shape]").forEach((b) =>
  b.addEventListener("click", () =>
    selectObject(b.dataset.shape)
  )
);

["dimA", "dimB", "dimC"].forEach((id) =>
  on(id, "input", () => {
    buildObject();

    if (id === "dimA") {
      moveSlider(num("dimA"));
    }
  })
);

on("zeroSlider", "input", (e) =>
  setZero(e.target.value)
);

on("zeroInput", "input", (e) =>
  setZero(e.target.value)
);

on("applyZeroButton", "click", () =>
  setZero($("zeroInput").value, true)
);

on("zeroResetButton", "click", () =>
  setZero(0, true)
);

on("fitButton", "click", fullView);
on("jawsButton", "click", jawView);

on("zoomInButton", "click", () => zoom(0.82));
on("zoomOutButton", "click", () => zoom(1.22));

on("scaleButton", "click", () => {
  $("scaleInset").hidden = !$("scaleInset").hidden;
  update();
});

on("closeInsetButton", "click", () => {
  $("scaleInset").hidden = true;
});


/* ---------- lighting ---------- */

const glint = new THREE.DirectionalLight(0xffffff, 1.6);

glint.position.set(-0.4, 0.5, 0.8);

scene.add(glint);


/* ---------- editable number boxes ---------- */

// Allows the user to type a jaw opening or zero error.
// Fixes the previous issue where the old value was applied again.

function typingBox(id, min, max, apply) {
  const box = document.createElement("input");

  Object.assign(box, {
    id,
    type: "number",
    step: 0.05,
    min,
    max,
    inputMode: min < 0 ? "text" : "decimal",
    value: "0.00"
  });

  box.className = "readout";
  box.title = "Tap and type a value in mm";

  box.style.cssText =
    "width:104px;color:#fff;font:inherit;font-size:16px;border-color:#087cff";

  $(id).replaceWith(box);

  box.addEventListener("change", () => {
    apply(Number(box.value));

    box.blur();

    if (id === "jawValue") {
      box.value = opening.toFixed(2);
    } else {
      box.value = zeroError.toFixed(2);
    }
  });

  box.addEventListener("focus", () => {
    box.select();
  });
}


typingBox(
  "jawValue",
  0,
  MAX.toFixed(2),
  moveSlider
);

typingBox(
  "zeroValue",
  -ZERO_LIMIT,
  ZERO_LIMIT,
  (v) => setZero(v, true)
);

["zeroSlider", "zeroInput"].forEach((id) => {
  $(id).min = -ZERO_LIMIT;
  $(id).max = ZERO_LIMIT;
});

document.querySelectorAll(
  "#zeroPanel .range-labels span"
).forEach((el, i) => {
  el.textContent = [
    `−${ZERO_LIMIT} mm`,
    "0 mm",
    `+${ZERO_LIMIT} mm`
  ][i];
});

const zeroLabel = document.querySelector(
  'label[for="zeroInput"]'
);

if (zeroLabel) {
  zeroLabel.textContent =
    `Or type the zero error you want (−${ZERO_LIMIT} to +${ZERO_LIMIT} mm)`;
}


/* ---------- touch dragging ---------- */

// Drag the sliding jaw with a finger

let drag = null;

const screen = (x, y) => {
  const v = new THREE.Vector3(x, y, 0.002).project(camera);
  const r = renderer.domElement.getBoundingClientRect();

  return {
    x: r.left + (v.x + 1) * r.width / 2,
    y: r.top + (1 - v.y) * r.height / 2
  };
};


viewer.addEventListener("pointerdown", (e) => {
  const x = FIXED_FACE + opening * MM;

  const pts = [
    screen(x, 0.006),
    screen(x + 0.03, 0.006),
    screen(x, -0.062),
    screen(x + 0.03, -0.062)
  ];

  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);

  const pad = 24;

  if (
    !e.isPrimary ||
    e.clientX < Math.min(...xs) - pad ||
    e.clientX > Math.max(...xs) + pad ||
    e.clientY < Math.min(...ys) - pad ||
    e.clientY > Math.max(...ys) + pad
  ) {
    return;
  }

  const a = screen(x, -0.02);
  const b = screen(x + 0.01, -0.02);

  drag = {
    x: e.clientX,
    y: e.clientY,
    start: opening,
    dx: b.x - a.x,
    dy: b.y - a.y
  };

  controls.enabled = false;
}, true);


addEventListener("pointermove", (e) => {
  if (!drag || !e.isPrimary) return;

  const along =
    (e.clientX - drag.x) * drag.dx +
    (e.clientY - drag.y) * drag.dy;

  moveSlider(
    drag.start +
    10 * along /
    (drag.dx ** 2 + drag.dy ** 2 || 1)
  );
});


["pointerup", "pointercancel"].forEach((t) =>
  addEventListener(t, () => {
    drag = null;
    controls.enabled = true;
  })
);


// Show the jaw slider straight away

$("jawPanel")
  .querySelector('.panel-toggle[aria-expanded="false"]')
  ?.click();


/* ---------- model ---------- */

new GLTFLoader().load(
  "./verniercaliper.glb",

  (gltf) => {
    const root = gltf.scene;

    root.rotation.x = -Math.PI / 2;

    root.traverse((n) => {
      if (n.isMesh) {
        n.material = steel;
      }

      // The loader turns spaces in names into underscores

      if (!slider && /part[ _]?2/i.test(n.name)) {
        slider = n;
      }
    });

    scene.add(root);

    if (!slider) {
      $("status").textContent =
        "Sliding jaw not found in the model.";

      return;
    }

    closedX =
      slider.position.x - (MOVING_FACE - FIXED_FACE);

    addMainScale();

    moveSlider(opening);

    fullView();
  },

  undefined,

  () => {
    $("status").textContent =
      "Could not load verniercaliper.glb. Keep it beside index.html and run a local server.";
  }
);


update();

renderer.setAnimationLoop(() => {
  controls.update();
  renderer.render(scene, camera);
});
