import * as THREE from './vendor/three.module.js';

const shipForward = new THREE.Vector3(0, 0, -1);
const worldUp = new THREE.Vector3(0, 1, 0);
const orbit = new THREE.Spherical();
const vector = () => new THREE.Vector3();

const portalFragment = [
  'varying vec2 vUv; uniform float travel; uniform float strength;',
  'float hash(vec2 v){ return fract(sin(dot(v, vec2(127.1,311.7)))*43758.5453); }',
  'void main(){ vec2 p=(vUv-.5)*2.; float r=length(p); float a=atan(p.y,p.x);',
  'float tunnel=1./max(.08,r); float twist=a + .26*sin(tunnel*.6-travel*.3);',
  'float bands=pow(.5+.5*sin(tunnel*11.-travel*6.+sin(twist*6.)*1.7),8.);',
  'float streak=pow(.5+.5*sin(twist*73.+hash(vec2(floor(twist*13.),2.))*9.),14.);',
  'float rim=exp(-abs(r-.56)*19.); float fog=smoothstep(.05,.4,r);',
  'vec3 light=vec3(.10,.48,1.)*(bands*.36+rim*.36)+vec3(.53,.36,.95)*streak*.39;',
  'gl_FragColor=vec4((vec3(.018,.026,.08)+light*fog)*strength,1.); }'
].join('\n');

function buildShip() {
  const ship = new THREE.Group();
  const hull = new THREE.MeshStandardMaterial({ color: 0xa8b6be, metalness: .28, roughness: .45 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x2c3742, metalness: .25, roughness: .56 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x387987, emissive: 0x15677a, emissiveIntensity: .38 });
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  function plate(points, depth, height, material) {
    const shape = new THREE.Shape(points.map(([x, z]) => new THREE.Vector2(x, -z)));
    const mesh = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, {
      depth, bevelEnabled: true, bevelThickness: .035, bevelSize: .045, bevelSegments: 1, steps: 1
    }), material);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = height;
    ship.add(mesh);
  }
  function block(x, y, z, width, height, depth, material) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.scale.set(width, height, depth);
    ship.add(mesh);
    return mesh;
  }
  plate([[0, -1.52], [.34, -.83], [.46, .58], [.34, .98], [-.34, .98], [-.46, .58], [-.34, -.83]], .26, -.13, hull);
  plate([[0, -1.15], [.24, -.65], [.20, -.21], [-.20, -.21], [-.24, -.65]], .10, .13, glass);
  plate([[0, -.67], [1.34, .31], [1.15, .76], [0, .47], [-1.15, .76], [-1.34, .31]], .07, -.035, dark);
  const nozzle = new THREE.CylinderGeometry(.18, .23, .19, 12, 1, true);
  const hullLight = new THREE.MeshBasicMaterial({ color: 0x86d9ee });
  const engines = [];
  for (const side of [-1, 1]) {
    plate([[side * .65, -.30], [side * 1.02, -.22], [side * 1.14, .65], [side * .99, 1.06], [side * .71, 1.06]], .33, -.16, hull);
    const bell = new THREE.Mesh(nozzle, dark);
    bell.position.set(side * .86, 0, 1.14);
    bell.rotation.x = -Math.PI / 2;
    ship.add(bell);
    block(side * 1.13, .075, .64, .09, .045, .18, hullLight);
    engines.push({ x: side * .88, z: 1.14, axis: 'forward', direction: 1 },
      { x: side * 1.18, z: .5, axis: 'strafe', direction: -side },
      { x: side * .88, z: -.31, axis: 'forward', direction: -1 });
  }
  const flameGeometry = new THREE.ConeGeometry(.16, 1.35, 12, 1, true);
  const flames = engines.map(engine => {
    const material = new THREE.MeshBasicMaterial({ color: 0x58c5ff, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    const flame = new THREE.Mesh(flameGeometry, material);
    const direction = engine.axis === 'strafe' ? new THREE.Vector3(-engine.direction, 0, 0) : new THREE.Vector3(0, 0, engine.direction);
    const mount = new THREE.Group();
    mount.position.set(engine.x, 0, engine.z);
    mount.quaternion.setFromUnitVectors(worldUp, direction);
    flame.position.y = .65;
    mount.add(flame);
    ship.add(mount);
    return { ...engine, flame };
  });
  return { ship, flames };
}

function disposal(object) {
  const resources = new Set();
  object.traverse(node => {
    if (node.geometry) resources.add(node.geometry);
    if (node.material) resources.add(node.material);
  });
  resources.forEach(resource => resource.dispose());
}

export class FlightScene {
  constructor(canvas, onLost) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', { antialias: false, powerPreference: 'low-power' });
    if (!gl) throw new Error('This device could not start WebGL 2. You can continue in the image viewer.');
    this.renderer = new THREE.WebGLRenderer({ canvas, context: gl, antialias: false });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, matchMedia('(pointer: coarse)').matches ? 1.35 : 1.75));
    this.renderer.setClearColor(0x030612);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(57, 1, .001, 100000);
    this.scene.add(this.camera);
    this.scene.add(new THREE.HemisphereLight(0xdcefff, 0x405066, 2));
    const key = new THREE.DirectionalLight(0xadcfff, 2.2);
    key.position.set(-4, 8, 5);
    this.scene.add(key);
    Object.assign(this, buildShip());
    this.scene.add(this.ship);
    this.portal = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      vertexShader: 'varying vec2 vUv; void main(){vUv=uv; gl_Position=vec4(position.xy,.99999,1.);}',
      fragmentShader: portalFragment, uniforms: { travel: { value: 0 }, strength: { value: 1 } },
      depthWrite: false, depthTest: false
    }));
    this.portal.frustumCulled = false;
    this.portal.renderOrder = -20;
    this.portal.visible = false;
    this.scene.add(this.portal);
    this.velocity = vector();
    this.cameraFocus = vector();
    this.desired = vector();
    this.desiredVelocity = vector();
    this.direction = vector();
    this.right = vector();
    this.offset = vector();
    this.rotation = new THREE.Quaternion();
    this.ray = new THREE.Raycaster();
    this.cursor = new THREE.Vector2();
    this.resize = new ResizeObserver(() => {
      const { clientWidth: width, clientHeight: height } = canvas;
      if (!width || !height) return;
      this.camera.aspect = width / height;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(width, height, false);
    });
    this.resize.observe(canvas);
    this.lost = event => { event.preventDefault(); onLost(); };
    canvas.addEventListener('webglcontextlost', this.lost);
    this.scale = 1;
    this.reset();
  }

  setStars(stars) {
    if (this.cloud) { this.scene.remove(this.cloud); disposal(this.cloud); }
    this.stars = stars;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(stars.flatMap(star => star.xyz), 3));
    const colors = [], brightness = [];
    for (const star of stars) {
      const magnitude = Number.isFinite(star.phot_g_mean_mag) ? star.phot_g_mean_mag : 15;
      const glow = THREE.MathUtils.clamp((18 - magnitude) / 12, .08, 1);
      colors.push(.63 + glow * .30, .74 + glow * .23, .92 + glow * .08);
      brightness.push(glow);
    }
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geometry.setAttribute('glow', new THREE.Float32BufferAttribute(brightness, 1));
    const material = new THREE.ShaderMaterial({
      vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
      uniforms: { pixelRatio: { value: this.renderer.getPixelRatio() } },
      vertexShader: 'attribute float glow; varying vec3 tint; varying float luminosity; uniform float pixelRatio; void main(){ tint=color; luminosity=glow; gl_PointSize=(2.+glow*6.)*pixelRatio; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: 'varying vec3 tint; varying float luminosity; void main(){ float r=length(gl_PointCoord-.5)*2.; float core=exp(-r*r*5.); gl_FragColor=vec4(tint,core*(.35+.65*luminosity)*(1.-smoothstep(.72,1.,r))); }'
    });
    this.cloud = new THREE.Points(geometry, material);
    this.scene.add(this.cloud);
    const offsets = stars.map(star => Math.hypot(star.xyz[0], star.xyz[1])).sort((a, b) => a - b);
    const localWidth = offsets[Math.floor(offsets.length * .35)] || .5;
    this.scale = THREE.MathUtils.clamp(localWidth * .18, .025, .6);
    this.reset();
  }

  reset() {
    this.ship.position.set(0, 0, this.scale * 5);
    this.ship.scale.setScalar(this.scale);
    this.ship.quaternion.identity();
    this.velocity.set(0, 0, 0);
    this.recenter();
    this.camera.position.copy(this.ship.position).add(this.offset.set(0, this.scale * 2.2, this.scale * 6));
    this.cameraFocus.copy(this.ship.position);
  }

  recenter() {
    this.yaw = 0;
    this.pitch = .31;
    this.chase = 7.8;
  }

  look(dx, dy) {
    this.yaw -= dx * .006;
    this.pitch = THREE.MathUtils.clamp(this.pitch - dy * .006, -1.22, 1.22);
  }

  zoom(delta) { this.chase = THREE.MathUtils.clamp(this.chase * Math.exp(delta), 3.4, 15); }

  update(dt, input, mode, time, age) {
    const inPortal = mode === 'jump' || mode === 'still-jump';
    const traveling = mode === 'launch' || mode === 'jump';
    this.portal.visible = inPortal;
    this.portal.material.uniforms.travel.value = mode === 'still-jump' ? 0 : time;
    this.portal.material.uniforms.strength.value = mode === 'jump' ? Math.min(1, .3 + age * 2.3) : 1;
    if (this.cloud) this.cloud.visible = !inPortal;
    const forward = traveling ? 1 : input.forward;
    const strafe = traveling ? 0 : input.strafe;
    this.direction.set(-Math.sin(this.yaw) * Math.cos(this.pitch), -Math.sin(this.pitch), -Math.cos(this.yaw) * Math.cos(this.pitch));
    this.right.crossVectors(this.direction, worldUp).normalize();
    this.desiredVelocity.copy(this.direction).multiplyScalar(forward).addScaledVector(this.right, strafe);
    if (this.desiredVelocity.lengthSq() > 1) this.desiredVelocity.normalize();
    if (mode === 'flight') {
      this.desiredVelocity.multiplyScalar(this.scale * 7);
      this.velocity.lerp(this.desiredVelocity, 1 - Math.exp(-dt * (forward || strafe ? 3.8 : 7.5)));
      if (this.velocity.lengthSq() < 1e-8) this.velocity.set(0, 0, 0);
      this.ship.position.addScaledVector(this.velocity, dt);
      if (forward || strafe) {
        this.rotation.setFromUnitVectors(shipForward, this.desiredVelocity.normalize());
        this.ship.quaternion.slerp(this.rotation, 1 - Math.exp(-dt * 5));
      }
    }
    for (const { axis, direction, flame } of this.flames) {
      const firing = Math.max(0, direction * (axis === 'forward' ? forward : strafe));
      flame.material.opacity = THREE.MathUtils.lerp(flame.material.opacity, firing * .84, 1 - Math.exp(-dt * 14));
      flame.scale.set(1, .6 + firing * (.6 + .13 * Math.sin(time * 32)), 1);
    }
    const chase = this.chase * this.scale * (mode === 'launch' ? 1 + 2.6 * Math.exp(-age * 4) : 1);
    orbit.set(chase, Math.PI / 2 - this.pitch, this.yaw);
    this.desired.copy(this.ship.position).add(this.offset.setFromSpherical(orbit));
    if (mode === 'flight' || mode === 'launch') {
      this.camera.position.lerp(this.desired, 1 - Math.exp(-dt * 7));
      this.cameraFocus.lerp(this.ship.position, 1 - Math.exp(-dt * 10));
    }
    this.camera.lookAt(this.cameraFocus);
    this.renderer.render(this.scene, this.camera);
  }

  pick(event) {
    if (!this.cloud?.visible || !this.stars.length) return null;
    const rect = this.canvas.getBoundingClientRect();
    const screenX = event.clientX - rect.left, screenY = event.clientY - rect.top;
    this.cursor.set(screenX / rect.width * 2 - 1, 1 - screenY / rect.height * 2);
    this.ray.setFromCamera(this.cursor, this.camera);
    // A world-space ray tolerance is useful nearby, but screen-space distance
    // also makes distant points the same size on hover as they are on screen.
    this.ray.params.Points.threshold = this.scale * .075;
    const nearby = this.ray.intersectObject(this.cloud).map(hit => hit.index);
    const indices = new Set(nearby);
    const projected = this.offset;
    let best = null, bestDistance = 13 ** 2;
    const consider = (star, index) => {
      projected.fromArray(star.xyz).project(this.camera);
      if (projected.z < -1 || projected.z > 1) return;
      const dx = screenX - (projected.x + 1) * rect.width / 2;
      const dy = screenY - (1 - projected.y) * rect.height / 2;
      const distance = dx ** 2 + dy ** 2;
      if (distance < bestDistance) { best = this.stars[index]; bestDistance = distance; }
    };
    for (const index of indices) consider(this.stars[index], index);
    if (!best) this.stars.forEach(consider);
    return best;
  }

  dispose() {
    this.resize.disconnect();
    this.canvas.removeEventListener('webglcontextlost', this.lost);
    disposal(this.scene);
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
