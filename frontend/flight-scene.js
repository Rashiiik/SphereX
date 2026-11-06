import * as THREE from './vendor/three.module.js';
import { flightAxes, solarRadiusParsecs } from './flight-data.js';

const shipForward = new THREE.Vector3(0, 0, -1);
const worldUp = new THREE.Vector3(0, 1, 0);
const orbit = new THREE.Spherical();
const vector = () => new THREE.Vector3();
const closeLimit = 1.25;

function starColor(star) {
  const temperature = star.teff_gspphot;
  const colorIndex = star.bp_rp;
  const tint = Number.isFinite(temperature) && temperature > 0
    ? Math.log(temperature / 5800) / Math.log(2)
    : Number.isFinite(colorIndex) ? (.8 - colorIndex) / 1.5 : 0;
  const white = new THREE.Color(0xfff1e3);
  return white.lerp(new THREE.Color(tint < 0 ? 0xff7849 : 0x91c5ff), Math.min(.85, Math.abs(tint)));
}

export function buildBackdrop() {
  const material = new THREE.ShaderMaterial({
    uniforms: {
      sky: { value: null }, forward: { value: new THREE.Vector3(1, 0, 0) },
      east: { value: new THREE.Vector3(0, 1, 0) }, north: { value: new THREE.Vector3(0, 0, 1) }
    },
    vertexShader: 'varying vec3 direction; void main(){direction=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: [
      'varying vec3 direction; uniform sampler2D sky; uniform vec3 forward,east,north;',
      'void main(){ vec3 v=normalize(-direction.x*east+direction.y*north-direction.z*forward);',
      'vec2 uv=vec2(fract(.5-atan(v.y,v.x)/6.2831853),.5+asin(clamp(v.z,-1.,1.))/3.14159265);',
      'gl_FragColor=vec4(texture2D(sky,uv).rgb*.67+vec3(.012,.016,.026),1.); }'
    ].join('\n'),
    side: THREE.BackSide, depthTest: false, depthWrite: false
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(80, 32, 16), material);
  mesh.renderOrder = -100;
  mesh.visible = false;
  return mesh;
}

function buildCloseStar() {
  const material = new THREE.ShaderMaterial({
    uniforms: { tint: { value: new THREE.Color() }, time: { value: 0 } },
    vertexShader: 'varying vec3 surface,viewNormal,viewDir; void main(){surface=position; vec4 p=modelViewMatrix*vec4(position,1.); viewNormal=normalMatrix*normal; viewDir=-p.xyz; gl_Position=projectionMatrix*p;}',
    fragmentShader: [
      'uniform vec3 tint; uniform float time; varying vec3 surface,viewNormal,viewDir;',
      'float hash(vec3 p){return fract(sin(dot(p,vec3(127.1,311.7,74.7)))*43758.5453);}',
      'float noise(vec3 p){vec3 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);',
      'return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),',
      'mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y),f.z);}',
      'void main(){vec3 p=surface+vec3(0.,time*.006,0.); float cells=noise(p*39.)*.56+noise(p*83.)*.30+noise(p*13.)*.14;',
      'float limb=pow(max(0.,dot(normalize(viewNormal),normalize(viewDir))),.46);',
      'gl_FragColor=vec4(tint*(.55+.34*limb+.29*cells)+vec3(.13)*pow(cells,3.),1.);',
      '#include <colorspace_fragment>',
      '}'
    ].join('\n')
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), material);
  mesh.visible = false;
  return mesh;
}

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

export function buildShip() {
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

export function disposal(object) {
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
    this.backdrop = buildBackdrop();
    this.closeStar = buildCloseStar();
    this.scene.add(this.backdrop, this.closeStar);
    this.skyTexture = new THREE.TextureLoader().load(new URL('./flight-star-map.jpg', import.meta.url).href, texture => {
      if (this.disposed) { texture.dispose(); return; }
      texture.wrapS = THREE.RepeatWrapping;
      this.backdrop.material.uniforms.sky.value = texture;
      this.backdrop.visible = true;
    });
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

  setStars(stars, target) {
    this.cancelApproach();
    this.returnToCruise();
    const axes = flightAxes(target.raDeg, target.decDeg);
    for (const axis of ['forward', 'east', 'north']) this.backdrop.material.uniforms[axis].value.fromArray(axes[axis]);
    if (this.cloud) { this.scene.remove(this.cloud); disposal(this.cloud); }
    this.stars = stars;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(stars.flatMap(star => star.xyz), 3));
    const colors = [], brightness = [];
    for (const star of stars) {
      const magnitude = Number.isFinite(star.phot_g_mean_mag) ? star.phot_g_mean_mag : 15;
      const glow = THREE.MathUtils.clamp((18 - magnitude) / 12, .08, 1);
      const color = starColor(star);
      colors.push(color.r, color.g, color.b);
      brightness.push(glow);
    }
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geometry.setAttribute('glow', new THREE.Float32BufferAttribute(brightness, 1));
    geometry.setAttribute('starIndex', new THREE.Float32BufferAttribute(stars.map((_, index) => index), 1));
    const material = new THREE.ShaderMaterial({
      vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
      uniforms: { pixelRatio: { value: this.renderer.getPixelRatio() }, nearBoost: { value: 0 },
        approachIndex: { value: -1 }, approachProgress: { value: 0 } },
      vertexShader: [
        'attribute float glow,starIndex; varying vec3 tint; varying float luminosity;',
        'uniform float pixelRatio,nearBoost,approachIndex,approachProgress;',
        'void main(){tint=color; luminosity=glow; vec4 p=modelViewMatrix*vec4(position,1.);',
        'float growing=(1.-step(.5,abs(starIndex-approachIndex)))*28.*approachProgress*approachProgress;',
        'gl_PointSize=(2.+glow*6.+clamp(nearBoost/max(.001,length(p.xyz)),0.,38.)+growing)*pixelRatio;',
        'gl_Position=projectionMatrix*p;}'
      ].join('\n'),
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
    this.lookBackAngle = 0;
    this.snapCamera();
  }

  recenter() {
    this.yaw = 0;
    this.pitch = .31;
    this.chase = 7.8;
    this.lookingBack = false;
  }

  toggleLookBack() { this.lookingBack = !this.lookingBack; }

  face(direction) {
    this.yaw = Math.atan2(-direction.x, -direction.z);
    this.pitch = -Math.asin(THREE.MathUtils.clamp(direction.y, -.9999, .9999));
    this.ship.quaternion.setFromUnitVectors(shipForward, direction);
  }

  beginApproach(star, reducedMotion) {
    if (!star.xyz || this.closeFlight) return;
    const start = this.ship.position.clone();
    const center = vector().fromArray(star.xyz);
    const outward = start.clone().sub(center);
    const distance = outward.length();
    if (distance < 1e-9) outward.set(0, 0, 1);
    else outward.divideScalar(distance);
    const endpoint = center.clone().addScaledVector(outward, Math.min(distance * .08, this.scale * 2));
    this.approach = { star, index: this.stars.findIndex(item => item.source_id === star.source_id), start, center, outward, endpoint, elapsed: 0,
      duration: reducedMotion ? 0 : Math.min(4.5, 2.2 + Math.log1p(distance) * .45) };
    this.lookingBack = false;
    this.lookBackAngle = 0;
    this.velocity.set(0, 0, 0);
    this.face(outward.clone().negate());
    this.snapCamera();
  }

  cancelApproach() {
    if (!this.approach) return;
    this.approach = null;
    this.velocity.set(0, 0, 0);
  }

  enterClose(approach) {
    const { star, outward } = approach;
    this.closeFlight = { star, radiusSolar: null, cruisePosition: this.ship.position.clone(), cruiseScale: this.scale,
      cruiseYaw: this.yaw, cruisePitch: this.pitch, cruiseChase: this.chase };
    this.approach = null;
    this.scale = .055;
    this.chase = 7.8;
    this.ship.scale.setScalar(this.scale);
    this.ship.position.copy(outward).multiplyScalar(8);
    this.velocity.set(0, 0, 0);
    this.closeStar.material.uniforms.tint.value.copy(starColor(star));
    this.snapCamera();

    // Nearby catalog stars keep their direction as seen from the visited star.
    // The close-flight frame is in stellar radii, so render them as distant points.
    const geometry = this.cloud.geometry.clone();
    const positions = geometry.attributes.position;
    for (let i = 0; i < this.stars.length; i++) {
      this.offset.fromArray(this.stars[i].xyz).sub(approach.center).normalize().multiplyScalar(1500);
      positions.setXYZ(i, this.offset.x, this.offset.y, this.offset.z);
    }
    this.closeSky = new THREE.Points(geometry, this.cloud.material);
    this.closeSky.frustumCulled = false;
    this.scene.add(this.closeSky);
  }

  setProfile(sourceId, radiusSolar) {
    if (this.closeFlight?.star.source_id === sourceId && Number.isFinite(radiusSolar) && radiusSolar > 0) {
      this.closeFlight.radiusSolar = radiusSolar;
    }
  }

  returnToCruise() {
    const close = this.closeFlight;
    if (!close) return;
    this.closeFlight = null;
    this.scene.remove(this.closeSky);
    this.closeSky.geometry.dispose();
    this.closeSky = null;
    this.closeStar.visible = false;
    this.scale = close.cruiseScale;
    this.yaw = close.cruiseYaw;
    this.pitch = close.cruisePitch;
    this.chase = close.cruiseChase;
    this.lookingBack = false;
    this.lookBackAngle = 0;
    this.ship.scale.setScalar(this.scale);
    this.ship.position.copy(close.cruisePosition);
    this.face(this.direction.set(-Math.sin(this.yaw) * Math.cos(this.pitch), -Math.sin(this.pitch), -Math.cos(this.yaw) * Math.cos(this.pitch)));
    this.velocity.set(0, 0, 0);
    this.snapCamera();
  }

  position() {
    const local = this.ship.position.toArray();
    const close = this.closeFlight;
    const radiusPc = (close?.radiusSolar || 0) * solarRadiusParsecs;
    return { local, cruise: close ? close.star.xyz.map((value, index) => value + local[index] * radiusPc) : local,
      radiusSolar: close?.radiusSolar, remaining: this.approach?.center.distanceTo(this.ship.position) };
  }

  snapCamera() {
    const lift = this.closeFlight ? .22 : 0;
    orbit.set(this.chase * this.scale, THREE.MathUtils.clamp(Math.PI / 2 - this.pitch - lift, .04, Math.PI - .04), this.yaw);
    this.camera.position.copy(this.ship.position).add(this.offset.setFromSpherical(orbit));
    this.cameraFocus.copy(this.ship.position);
    this.cameraFocus.y += this.scale * .65;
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
    let arrived = false;
    const approaching = mode === 'flight' && this.approach;
    let approachProgress = 0;
    if (approaching) {
      approaching.elapsed += dt;
      const fraction = approaching.duration ? Math.min(1, approaching.elapsed / approaching.duration) : 1;
      approachProgress = fraction;
      this.ship.position.lerpVectors(approaching.start, approaching.endpoint, fraction * fraction * (3 - 2 * fraction));
      if (fraction === 1) { this.enterClose(approaching); arrived = true; }
    }
    if (this.cloud) {
      this.cloud.visible = !inPortal && !this.closeFlight;
      const uniforms = this.cloud.material.uniforms;
      uniforms.nearBoost.value = this.closeFlight ? 0 : this.scale * 12;
      uniforms.approachIndex.value = this.approach?.index ?? -1;
      uniforms.approachProgress.value = approachProgress;
    }
    if (this.closeSky) this.closeSky.visible = !inPortal;
    this.closeStar.visible = Boolean(this.closeFlight && !inPortal);
    this.closeStar.material.uniforms.time.value = time;
    const forward = traveling || approaching ? 1 : input.forward;
    const strafe = traveling ? 0 : input.strafe;
    this.direction.set(-Math.sin(this.yaw) * Math.cos(this.pitch), -Math.sin(this.pitch), -Math.cos(this.yaw) * Math.cos(this.pitch));
    this.right.crossVectors(this.direction, worldUp).normalize();
    this.desiredVelocity.copy(this.direction).multiplyScalar(forward).addScaledVector(this.right, strafe);
    if (this.desiredVelocity.lengthSq() > 1) this.desiredVelocity.normalize();
    if (mode === 'flight' && !approaching) {
      const speed = this.closeFlight ? THREE.MathUtils.clamp(this.ship.position.length() - 1, .22, 2.1) : this.scale * 7;
      this.desiredVelocity.multiplyScalar(speed);
      this.velocity.lerp(this.desiredVelocity, 1 - Math.exp(-dt * (forward || strafe ? 3.8 : 7.5)));
      if (this.velocity.lengthSq() < 1e-8) this.velocity.set(0, 0, 0);
      this.ship.position.addScaledVector(this.velocity, dt);
      if (this.closeFlight && this.ship.position.length() < closeLimit) {
        this.ship.position.setLength(closeLimit);
        this.velocity.set(0, 0, 0);
      }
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
    if (mode === 'flight' || mode === 'launch') {
      const previousAngle = this.lookBackAngle;
      this.lookBackAngle = THREE.MathUtils.lerp(previousAngle, this.lookingBack ? Math.PI : 0, 1 - Math.exp(-dt * 9));
      // Rotate around the ship before applying chase damping. Interpolating
      // directly between opposite viewpoints would send the camera through it.
      this.camera.position.sub(this.ship.position).applyAxisAngle(worldUp, this.lookBackAngle - previousAngle).add(this.ship.position);
      const lift = this.closeFlight ? .22 : 0;
      orbit.set(chase, THREE.MathUtils.clamp(Math.PI / 2 - this.pitch - lift, .04, Math.PI - .04), this.yaw + this.lookBackAngle);
      this.desired.copy(this.ship.position).add(this.offset.setFromSpherical(orbit));
      this.camera.position.lerp(this.desired, 1 - Math.exp(-dt * 7));
      this.desired.copy(this.ship.position);
      this.desired.y += this.scale * .65;
      this.cameraFocus.lerp(this.desired, 1 - Math.exp(-dt * 10));
    }
    if (this.closeFlight && this.camera.position.length() < 1.08) {
      if (this.camera.position.lengthSq() < 1e-6) this.camera.position.copy(this.ship.position);
      this.camera.position.setLength(1.08);
    }
    this.camera.lookAt(this.cameraFocus);
    this.backdrop.position.copy(this.camera.position);
    this.renderer.render(this.scene, this.camera);
    return arrived;
  }

  pick(event) {
    if (!this.closeStar.visible && (!this.cloud?.visible || !this.stars.length)) return null;
    const rect = this.canvas.getBoundingClientRect();
    const screenX = event.clientX - rect.left, screenY = event.clientY - rect.top;
    this.cursor.set(screenX / rect.width * 2 - 1, 1 - screenY / rect.height * 2);
    this.ray.setFromCamera(this.cursor, this.camera);
    if (this.closeStar.visible) return this.ray.intersectObject(this.closeStar).length ? this.closeFlight.star : null;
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
    this.disposed = true;
    this.resize.disconnect();
    this.canvas.removeEventListener('webglcontextlost', this.lost);
    disposal(this.scene);
    this.skyTexture.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
