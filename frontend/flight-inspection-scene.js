import * as THREE from './vendor/three.module.js';
import { buildBackdrop, buildShip, disposal } from './flight-scene.js';
import { flightAxes } from './flight-data.js';
import { canvasToSky, skyToCanvas } from './sky-projection.js';

export class InspectionScene {
  constructor(canvas, field, size, onLost) {
    const context = canvas.getContext('webgl2', { antialias: true });
    if (!context) throw new Error('WebGL 2 is unavailable. You can continue in the image viewer.');
    this.renderer = new THREE.WebGLRenderer({ canvas, context });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.75));
    this.canvas = canvas;
    this.field = field;
    this.size = size;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x080c18);
    this.camera = new THREE.PerspectiveCamera(45, 1, .01, 120);
    this.image = document.createElement('canvas');
    this.image.width = this.image.height = size;
    this.texture = new THREE.CanvasTexture(this.image);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.magFilter = THREE.NearestFilter;
    this.texture.minFilter = THREE.NearestFilter;
    this.texture.generateMipmaps = false;
    this.surface = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicMaterial({
      map: this.texture, toneMapped: false
    }));
    this.surface.visible = false;
    this.scene.add(this.surface);
    this.backdrop = buildBackdrop();
    const axes = flightAxes(field.raDeg, field.decDeg);
    for (const axis of Object.keys(axes)) this.backdrop.material.uniforms[axis].value.fromArray(axes[axis]);
    this.scene.add(this.backdrop);
    this.skyTexture = new THREE.TextureLoader().load(new URL('./flight-star-map.jpg', import.meta.url).href, texture => {
      if (this.disposed) { texture.dispose(); return; }
      texture.wrapS = THREE.RepeatWrapping;
      this.backdrop.material.uniforms.sky.value = texture;
      this.backdrop.visible = true;
      this.render();
    });
    this.marker = new THREE.Mesh(new THREE.RingGeometry(.018, .024, 40), new THREE.MeshBasicMaterial({ color: 0x70f2ef, depthTest: false }));
    this.marker.position.z = .004;
    this.marker.visible = false;
    this.marker.renderOrder = 10;
    this.scene.add(this.marker);
    this.ship = buildShip().ship;
    this.ship.rotation.x = .24;
    this.scene.add(this.ship, new THREE.HemisphereLight(0xdcefff, 0x405066, 2.6));
    this.center = new THREE.Vector2();
    this.zoom = 1;
    this.ray = new THREE.Raycaster();
    this.resize = new ResizeObserver(() => {
      const { clientWidth, clientHeight } = canvas;
      if (!clientWidth || !clientHeight) return;
      this.camera.aspect = clientWidth / clientHeight;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(clientWidth, clientHeight, false);
      this.render();
    });
    this.resize.observe(canvas);
    this.onLost = event => { event.preventDefault(); onLost(); };
    canvas.addEventListener('webglcontextlost', this.onLost);
  }

  setMarker(sky) {
    const pixel = sky && skyToCanvas({ ...sky, size: this.size, centerRaDeg: this.field.raDeg, centerDecDeg: this.field.decDeg });
    this.marker.visible = Boolean(pixel && [pixel.x, pixel.y].every(value => value >= -.5 && value <= this.size - .5));
    if (this.marker.visible) {
      const { x, y } = pixel;
      this.marker.position.x = 2 * (x + .5) / this.size - 1;
      this.marker.position.y = 1 - 2 * (y + .5) / this.size;
    }
    this.render();
    return this.marker.visible;
  }

  pick(event) {
    if (!this.surface.visible) return null;
    const bounds = this.canvas.getBoundingClientRect();
    this.ray.setFromCamera({ x: 2 * (event.clientX - bounds.left) / bounds.width - 1,
      y: 1 - 2 * (event.clientY - bounds.top) / bounds.height }, this.camera);
    const hit = this.ray.intersectObject(this.surface)[0];
    if (!hit) return null;
    return canvasToSky({ x: hit.uv.x * this.size - .5, y: (1 - hit.uv.y) * this.size - .5,
      size: this.size, centerRaDeg: this.field.raDeg, centerDecDeg: this.field.decDeg });
  }

  updateImage() {
    this.surface.visible = true;
    this.texture.needsUpdate = true;
    this.render();
  }

  render() {
    if (this.disposed) return;
    const distance = 3.05 / Math.min(1, this.camera.aspect) / this.zoom;
    this.camera.position.set(this.center.x, this.center.y, distance);
    this.backdrop.position.copy(this.camera.position);
    this.marker.scale.setScalar(1 / this.zoom);
    this.ship.visible = this.zoom < 2.65;
    this.ship.position.set(this.center.x - .13 * distance, this.center.y - .24 * distance, distance * .37);
    this.ship.scale.setScalar(distance * .028);
    this.renderer.render(this.scene, this.camera);
  }

  fly(close, duration, onArrival) {
    this.stop();
    const start = this.center.clone();
    const destination = close ? this.marker.position : new THREE.Vector2();
    const startZoom = this.zoom;
    const endZoom = close ? 2.8 : 1;
    const started = performance.now();
    const draw = now => {
      const progress = duration ? Math.min(1, (now - started) / duration) : 1;
      const ease = progress * progress * (3 - 2 * progress);
      this.center.lerpVectors(start, destination, ease);
      this.zoom = THREE.MathUtils.lerp(startZoom, endZoom, ease);
      this.render();
      if (progress < 1) this.animation = requestAnimationFrame(draw);
      else onArrival();
    };
    draw(started);
  }

  stop() { cancelAnimationFrame(this.animation); }

  dispose() {
    this.disposed = true;
    this.stop();
    this.resize.disconnect();
    this.canvas.removeEventListener('webglcontextlost', this.onLost);
    this.texture.dispose();
    this.skyTexture.dispose();
    disposal(this.scene);
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
