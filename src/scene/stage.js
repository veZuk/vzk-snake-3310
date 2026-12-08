import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

function createSoftShadowTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(size / 2, size / 2, 12, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.52)');
  grad.addColorStop(0.45, 'rgba(0, 0, 0, 0.24)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class PhoneStage {
  constructor(canvas, phone, { onKeyClick, onContextLost, onContextRestored } = {}) {
    this.canvas = canvas;
    this.phone = phone;
    this.onKeyClick = onKeyClick;
    this.onContextLost = onContextLost;
    this.onContextRestored = onContextRestored;

    this.cameraMode = 'play'; // 'play' | 'closeup' | 'orbit'
    this.touchPadVisible = false;
    this.contextLost = false;
    this.viewportWidth = window.innerWidth || 1280;
    this.viewportHeight = window.innerHeight || 720;

    this.pointerNdc = new THREE.Vector2(0, 0);
    this.parallaxNdc = new THREE.Vector2(0, 0);
    this.smoothPointer = new THREE.Vector2(0, 0);
    this._arcWaypoint = new THREE.Vector3();
    this._localCamPos = new THREE.Vector3();
    this.raycaster = new THREE.Raycaster();
    this.activePointers = new Set();
    this.tapPointerId = null;
    this.tapDownKeyId = null;
    this.lastDownHitKey = false;
    this.pointerDownPos = { x: 0, y: 0 };

    this._reducedMotionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)') ?? null;
    this.reducedMotion = this._reducedMotionQuery?.matches ?? false;
    this._onReducedMotionChange = (e) => {
      this.reducedMotion = Boolean(e.matches);
    };
    this._reducedMotionQuery?.addEventListener?.('change', this._onReducedMotionChange);

    this._initRenderer();
    this._initScene();
    this._initControls();
    this._bindEvents();
    this.resize();
    this.camera.position.copy(this.desiredCamPos);
    this.controls.target.copy(this.desiredTarget);
    this.camera.lookAt(this.controls.target);
  }

  _initRenderer() {
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
  }

  _initScene() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0b1019);
    this.scene.fog = new THREE.FogExp2(0x0b1019, 0.022);

    this.camera = new THREE.PerspectiveCamera(32, 16 / 9, 0.1, 100);
    this.camera.position.set(0.35, 1.35, 19.2);

    // Subtle procedural studio environment for authentic plastic & glass reflections
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const roomEnv = new RoomEnvironment();
    this.envRT = pmrem.fromScene(roomEnv, 0.04);
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = 0.65;
    roomEnv.dispose();
    pmrem.dispose();

    // Three-point studio lighting
    this.hemi = new THREE.HemisphereLight(0xd9e6ff, 0x151e2c, 0.55);
    this.scene.add(this.hemi);

    this.keyLight = new THREE.DirectionalLight(0xfff7ea, 1.65);
    this.keyLight.position.set(6.5, 9.5, 11.0);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.keyLight.shadow.camera.near = 2;
    this.keyLight.shadow.camera.far = 32;
    this.keyLight.shadow.camera.left = -8;
    this.keyLight.shadow.camera.right = 8;
    this.keyLight.shadow.camera.top = 9;
    this.keyLight.shadow.camera.bottom = -9;
    this.keyLight.shadow.bias = -0.0005;
    this.scene.add(this.keyLight);

    this.rimLight = new THREE.DirectionalLight(0x7fb4ff, 0.85);
    this.rimLight.position.set(-7.5, 4.0, -6.0);
    this.scene.add(this.rimLight);

    // Phone holder group (subtle float & pointer tilt in Play mode)
    this.phoneRig = new THREE.Group();
    this.phoneRig.add(this.phone.root);
    this.scene.add(this.phoneRig);

    // Subtle dynamic green LED bounce light locked to the phone rig
    this.lcdGlowLight = new THREE.PointLight(0x8fdc2e, 0.85, 8.5, 1.6);
    this.lcdGlowLight.position.set(0, 2.26, 2.35);
    this.phoneRig.add(this.lcdGlowLight);

    // Subtle grounded studio pedestal shadow beneath the handset
    this.shadowTex = createSoftShadowTexture();
    this.shadowPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(7.2, 4.6),
      new THREE.MeshBasicMaterial({
        map: this.shadowTex,
        transparent: true,
        depthWrite: false,
      }),
    );
    this.shadowPlane.rotation.x = -Math.PI / 2;
    this.shadowPlane.position.set(0, -6.28, -0.2);
    this.scene.add(this.shadowPlane);

    // Subtle matte studio desk backdrop surface
    this.floor = new THREE.Mesh(
      new THREE.CircleGeometry(28, 48),
      new THREE.MeshStandardMaterial({
        color: 0x0e1522,
        roughness: 0.92,
        metalness: 0.04,
      }),
    );
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.position.set(0, -6.32, 0);
    this.floor.receiveShadow = true;
    this.scene.add(this.floor);
  }

  _initControls() {
    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 4.5;
    this.controls.maxDistance = 36;
    this.controls.maxPolarAngle = Math.PI * 0.85;
    this.controls.target.set(0, 0.05, 0);
    this.controls.enabled = false;
    this.orbitTransitionActive = false;

    this._onControlsStart = () => {
      this.orbitTransitionActive = false;
    };
    this.controls.addEventListener('start', this._onControlsStart);

    this.desiredCamPos = new THREE.Vector3(0.45, 0.65, 25.8);
    this.desiredTarget = new THREE.Vector3(0, 0.05, 0.25);
  }

  _flushControlsDamping() {
    const savedPos = this.camera.position.clone();
    const savedTarget = this.controls.target.clone();
    const prevDamping = this.controls.enableDamping;
    this.controls.enableDamping = false;
    this.controls.update();
    this.controls.enableDamping = prevDamping;
    this.camera.position.copy(savedPos);
    this.controls.target.copy(savedTarget);
    this.camera.lookAt(this.controls.target);
  }

  resetInteractionState() {
    this.activePointers.clear();
    this.tapPointerId = null;
    this.tapDownKeyId = null;
    this.lastDownHitKey = false;
    this.canvas.style.cursor = this.cameraMode === 'orbit' ? 'grab' : 'default';
  }

  setCameraMode(mode) {
    if (mode !== 'play' && mode !== 'closeup' && mode !== 'orbit') return;
    const prevMode = this.cameraMode;
    if (prevMode === 'orbit' && mode !== 'orbit') {
      this._flushControlsDamping();
    }
    this.cameraMode = mode;
    this.controls.enabled = mode === 'orbit';
    this.tapPointerId = null;
    this.tapDownKeyId = null;
    this.canvas.style.cursor = mode === 'orbit' ? 'grab' : 'default';
    this._updateCameraGoals();
    this.orbitTransitionActive = mode === 'orbit';
  }

  cycleCameraMode() {
    const order = ['play', 'closeup', 'orbit'];
    const idx = (order.indexOf(this.cameraMode) + 1) % order.length;
    this.setCameraMode(order[idx]);
    return this.cameraMode;
  }

  setTouchPadVisible(visible, snap = false) {
    this.touchPadVisible = Boolean(visible);
    this._updateCameraGoals();
    if (snap && this.cameraMode !== 'orbit') {
      this.camera.position.copy(this.desiredCamPos);
      this.controls.target.copy(this.desiredTarget);
      this.camera.lookAt(this.controls.target);
    }
  }

  _updateCameraGoals() {
    const width = this.viewportWidth || window.innerWidth || 1280;
    const height = this.viewportHeight || window.innerHeight || 720;
    const aspect = Math.max(0.25, this.camera.aspect || 1.6);
    const tanHalfV = Math.tan(THREE.MathUtils.degToRad(this.camera.fov * 0.5));
    const tanHalfH = tanHalfV * aspect;
    const isPortrait = aspect < 0.85;
    const isPortraitMobile = width <= 780 && isPortrait;
    // Aligned strictly with CSS `@media (max-height: 500px)` and split-pad rule
    const isShortViewport = height <= 500;
    const isSplitPad = isShortViewport || (width >= 720 && aspect >= 0.85);
    const padActive = this.touchPadVisible && this.cameraMode !== 'orbit';

    // Exact horizontal half-width budget that keeps the full handset shell (±2.62) clear of split left/right docks
    const padFootprintPx = isShortViewport ? 162 : 196;
    const splitHalfFrac = Math.max(0.32, 1 - (2 * (padFootprintPx + 24)) / width);
    const splitHalfW = 2.62 / splitHalfFrac;

    if (this.cameraMode === 'play') {
      if (padActive && !isSplitPad) {
        // Portrait bottom console dock: keep full crown + earpiece + LCD + nav keys clearly between top HUD and bottom dock
        const distH = 2.60 / tanHalfH;
        const distV = 5.60 / tanHalfV;
        const zDist = Math.max(distH, distV) + 0.95;
        const targetY = 1.28;
        this.desiredCamPos.set(0, targetY + 0.14, zDist);
        this.desiredTarget.set(0, targetY, 0.55);
      } else if (padActive && isShortViewport) {
        // Landscape mobile with split left/right thumb controls: keep full 5-bar earpiece + SHMOKIA + LCD clear of top HUD & side pads
        const distV = 3.55 / tanHalfV;
        const distH = Math.max(4.60, splitHalfW) / tanHalfH;
        const zDist = Math.max(distV, distH) + 0.95;
        this.desiredCamPos.set(0, 2.35, zDist);
        this.desiredTarget.set(0, 2.35, 0.86);
      } else {
        // Exact frustum fit for entire 3310 handset (height 11.5, width 5.3) with clean HUD & split-pad clearance
        const halfHeightPad = isShortViewport ? 8.15 : isPortraitMobile ? 7.65 : 7.15;
        const halfWidthPad = padActive && isSplitPad ? splitHalfW : isPortraitMobile ? 3.15 : 3.25;
        const distV = halfHeightPad / tanHalfV;
        const distH = halfWidthPad / tanHalfH;
        const zDist = Math.max(distV, distH) + 1.05;
        const targetY = isPortraitMobile ? 0.42 : isShortViewport ? 0.14 : 0.02;
        this.desiredCamPos.set(isPortraitMobile ? 0 : 0.45, targetY + 0.35, zDist);
        this.desiredTarget.set(0, targetY, 0.25);
      }
    } else if (this.cameraMode === 'closeup') {
      if (padActive && !isSplitPad) {
        // Portrait closeup with bottom pad: place LCD + SHMOKIA logo cleanly above the D-pad
        const distH = 2.08 / tanHalfH;
        const distV = 3.4 / tanHalfV;
        const zDist = Math.max(distH, distV) + 0.92;
        this.desiredCamPos.set(0, 1.38, zDist);
        this.desiredTarget.set(0, 1.38, 0.86);
      } else {
        // Exact frustum fit for 84x48 LCD + bezel + earpiece clear of top HUD and split left/right side pads
        const distV = (isShortViewport ? 2.85 : padActive && isSplitPad ? 2.68 : 2.35) / tanHalfV;
        const distH = (padActive && isSplitPad ? splitHalfW : 2.15) / tanHalfH;
        const zDist = Math.max(distV, distH) + 0.92;
        const targetY = isShortViewport ? 2.52 : padActive && isSplitPad ? 2.55 : 2.46;
        this.desiredCamPos.set(0, targetY, zDist);
        this.desiredTarget.set(0, targetY, 0.86);
      }
    } else {
      // Full-handset 3/4 showcase angle for 3D Orbit inspection
      const distV = (isShortViewport ? 8.2 : 7.4) / tanHalfV;
      const distH = 3.8 / tanHalfH;
      const dist = Math.max(distV, distH) * 0.92;
      this.desiredCamPos.set(dist * 0.44, dist * 0.16, dist * 0.88);
      this.desiredTarget.set(0, 0.0, 0);
    }
  }

  _setPointerNdc(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return false;
    this.pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    return true;
  }

  _bindEvents() {
    this._onPointerMove = (e) => {
      if (e.pointerType !== 'mouse') return;
      if (!this._setPointerNdc(e.clientX, e.clientY)) return;
      this.parallaxNdc.copy(this.pointerNdc);

      if (this.cameraMode === 'orbit' && e.buttons !== 0) {
        this.canvas.style.cursor = 'grabbing';
        return;
      }

      const hit = this._pickKey(false);
      this.canvas.style.cursor = hit
        ? 'pointer'
        : this.cameraMode === 'orbit'
          ? 'grab'
          : 'default';
    };

    this._onPointerDown = (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      this.activePointers.add(e.pointerId);
      if (this.activePointers.size > 1) {
        // Multi-touch gesture (e.g., pinch zoom) cancels single-key tap
        this.tapPointerId = null;
        this.tapDownKeyId = null;
        this.lastDownHitKey = false;
        return;
      }
      this.pointerDownPos = { x: e.clientX, y: e.clientY };

      if (!this._setPointerNdc(e.clientX, e.clientY)) {
        this.tapPointerId = null;
        this.tapDownKeyId = null;
        this.lastDownHitKey = false;
        return;
      }

      // In Play/Closeup modes OrbitControls is disabled: trigger 3D keys immediately on pointerdown only
      if (this.cameraMode !== 'orbit') {
        const keyId = this._pickKey(e.pointerType !== 'mouse');
        this.tapPointerId = null;
        this.tapDownKeyId = null;
        if (keyId && this.onKeyClick) {
          this.lastDownHitKey = true;
          this.onKeyClick(keyId);
        } else {
          this.lastDownHitKey = false;
        }
        return;
      }

      // In Orbit mode defer key activation to pointerup only if pointerdown & pointerup hit the same key without dragging
      this.lastDownHitKey = false;
      this.tapPointerId = e.pointerId;
      this.tapDownKeyId = this._pickKey(e.pointerType !== 'mouse');
      if (e.pointerType === 'mouse' && !this.tapDownKeyId) {
        this.canvas.style.cursor = 'grabbing';
      }
    };

    this._releasePointer = (e) => {
      this.activePointers.delete(e.pointerId);
      if (e.pointerId === this.tapPointerId) {
        this.tapPointerId = null;
        this.tapDownKeyId = null;
      }
      if (this.activePointers.size === 0) {
        this.lastDownHitKey = false;
      }
    };

    this._onCanvasPointerUp = (e) => {
      const wasTapCandidate = e.pointerId === this.tapPointerId;
      const downKeyId = this.tapDownKeyId;
      this._releasePointer(e);

      if (this.cameraMode === 'orbit' && e.pointerType === 'mouse') {
        if (this._setPointerNdc(e.clientX, e.clientY)) {
          this.canvas.style.cursor = this._pickKey(false) ? 'pointer' : 'grab';
        } else {
          this.canvas.style.cursor = 'grab';
        }
      }

      if (!wasTapCandidate || this.cameraMode !== 'orbit' || !downKeyId) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;

      const dx = e.clientX - this.pointerDownPos.x;
      const dy = e.clientY - this.pointerDownPos.y;
      const maxDrift = e.pointerType === 'touch' ? 16 : 8;
      if (Math.hypot(dx, dy) > maxDrift) return;

      if (!this._setPointerNdc(e.clientX, e.clientY)) return;
      const upKeyId = this._pickKey(e.pointerType !== 'mouse');
      if (upKeyId === downKeyId && this.onKeyClick) {
        this.onKeyClick(downKeyId);
      }
    };

    this._onWindowPointerUp = (e) => {
      if (e.target !== this.canvas) {
        this._releasePointer(e);
        if (this.cameraMode === 'orbit' && e.pointerType === 'mouse') {
          this.canvas.style.cursor = 'grab';
        }
      }
    };

    this._onBlur = () => {
      this.resetInteractionState();
    };

    this._onVisibilityChange = () => {
      if (document.hidden) {
        this.resetInteractionState();
      }
    };

    this._onContextMenu = () => {
      this.resetInteractionState();
    };

    this._onContextLost = (e) => {
      e.preventDefault();
      this.contextLost = true;
      this.resetInteractionState();
      this.onContextLost?.();
    };

    this._onContextRestored = () => {
      this.contextLost = false;
      this.resize();
      this.onContextRestored?.();
    };

    this.canvas.addEventListener('pointermove', this._onPointerMove);
    this.canvas.addEventListener('pointerdown', this._onPointerDown);
    this.canvas.addEventListener('pointerup', this._onCanvasPointerUp);
    this.canvas.addEventListener('contextmenu', this._onContextMenu);
    this.canvas.addEventListener('webglcontextlost', this._onContextLost);
    this.canvas.addEventListener('webglcontextrestored', this._onContextRestored);
    window.addEventListener('pointercancel', this._releasePointer);
    window.addEventListener('pointerup', this._onWindowPointerUp);
    window.addEventListener('blur', this._onBlur);
    document.addEventListener('visibilitychange', this._onVisibilityChange);

    if (typeof ResizeObserver !== 'undefined') {
      this._resizeObserver = new ResizeObserver(() => this.resize());
      this._resizeObserver.observe(this.canvas.parentElement ?? this.canvas);
    }
  }

  _pickKey(forgiving = false) {
    // Reject clicks/hovers from behind the phone so rays cannot pass through the solid shell
    this.phone.root.updateMatrixWorld();
    this._localCamPos.copy(this.camera.position);
    this.phone.root.worldToLocal(this._localCamPos);
    if (this._localCamPos.z <= 0.85) {
      return null;
    }

    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const exactHits = this.raycaster.intersectObjects(this.phone.interactiveMeshes, false);
    if (exactHits.length > 0) {
      return exactHits[0].object.userData.keyId ?? null;
    }
    if (forgiving && this.phone.hitMeshes?.length) {
      const padHits = this.raycaster.intersectObjects(this.phone.hitMeshes, false);
      if (padHits.length > 0) {
        return padHits[0].object.userData.keyId ?? null;
      }
    }
    return null;
  }

  resize() {
    const container = this.canvas.parentElement ?? this.canvas;
    const width = Math.max(1, Math.round(container.clientWidth || window.innerWidth || 1280));
    const height = Math.max(1, Math.round(container.clientHeight || window.innerHeight || 720));
    this.viewportWidth = width;
    this.viewportHeight = height;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height, false);
    this._updateCameraGoals();
  }

  _lerpCameraAvoidingPhone(smooth) {
    if (smooth >= 1) {
      this.camera.position.copy(this.desiredCamPos);
      this.controls.target.copy(this.desiredTarget);
      this.camera.lookAt(this.controls.target);
      return;
    }
    // If transitioning from behind the handset back to the front, arc around the side instead of clipping through it
    if (this.camera.position.z < 0.25 && this.desiredCamPos.z > 1.0) {
      const sideSign = this.camera.position.x < 0 ? -1 : 1;
      const orbitRadius = Math.max(12, Math.hypot(this.camera.position.x, this.camera.position.z));
      this._arcWaypoint.set(sideSign * orbitRadius, this.desiredCamPos.y, 2.2);
      this.camera.position.lerp(this._arcWaypoint, smooth);
    } else {
      this.camera.position.lerp(this.desiredCamPos, smooth);
    }
    this.controls.target.lerp(this.desiredTarget, smooth);
    this.camera.lookAt(this.controls.target);
  }

  update(dtSec, elapsedSec) {
    if (this.contextLost) return;

    const smooth = this.reducedMotion ? 1 : 1 - Math.exp(-dtSec * 6.5);
    this.smoothPointer.lerp(this.parallaxNdc, smooth);

    // Sync ambient green screen glow light with LCD backlight state
    this.lcdGlowLight.intensity = 0.08 + this.phone.backlightValue * 0.95;

    if (this.cameraMode === 'play') {
      if (this.reducedMotion) {
        this.phoneRig.rotation.set(0, 0, 0);
        this.phoneRig.position.y = 0;
      } else {
        // Subtle living studio presence: gentle mouse parallax, zero distraction to LCD readability
        const targetRotY = this.smoothPointer.x * 0.14 - 0.03;
        const targetRotX = -this.smoothPointer.y * 0.07 + 0.03;
        this.phoneRig.rotation.y += (targetRotY - this.phoneRig.rotation.y) * smooth;
        this.phoneRig.rotation.x += (targetRotX - this.phoneRig.rotation.x) * smooth;
        this.phoneRig.position.y = Math.sin(elapsedSec * 1.15) * 0.055;
      }

      this._lerpCameraAvoidingPhone(smooth);
    } else if (this.cameraMode === 'closeup') {
      // Perfectly square to LCD for razor-sharp high-score play
      this.phoneRig.rotation.y += (0 - this.phoneRig.rotation.y) * smooth;
      this.phoneRig.rotation.x += (0 - this.phoneRig.rotation.x) * smooth;
      this.phoneRig.position.y += (0 - this.phoneRig.position.y) * smooth;

      this._lerpCameraAvoidingPhone(smooth);
    } else {
      // Free 3D Orbit inspection (smoothly frames full handset on entry until user drags)
      this.phoneRig.rotation.y += (0 - this.phoneRig.rotation.y) * smooth;
      this.phoneRig.rotation.x += (0 - this.phoneRig.rotation.x) * smooth;
      this.phoneRig.position.y = this.reducedMotion ? 0 : Math.sin(elapsedSec * 1.15) * 0.055;

      if (this.orbitTransitionActive) {
        if (smooth >= 1) {
          this.camera.position.copy(this.desiredCamPos);
          this.controls.target.copy(this.desiredTarget);
          this.orbitTransitionActive = false;
        } else {
          this.camera.position.lerp(this.desiredCamPos, smooth);
          this.controls.target.lerp(this.desiredTarget, smooth);
          if (
            this.camera.position.distanceTo(this.desiredCamPos) < 0.08 &&
            this.controls.target.distanceTo(this.desiredTarget) < 0.04
          ) {
            this.orbitTransitionActive = false;
          }
        }
      }
      this.controls.update();
    }

    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.canvas.removeEventListener('pointermove', this._onPointerMove);
    this.canvas.removeEventListener('pointerdown', this._onPointerDown);
    this.canvas.removeEventListener('pointerup', this._onCanvasPointerUp);
    this.canvas.removeEventListener('contextmenu', this._onContextMenu);
    this.canvas.removeEventListener('webglcontextlost', this._onContextLost);
    this.canvas.removeEventListener('webglcontextrestored', this._onContextRestored);
    window.removeEventListener('pointercancel', this._releasePointer);
    window.removeEventListener('pointerup', this._onWindowPointerUp);
    window.removeEventListener('blur', this._onBlur);
    document.removeEventListener('visibilitychange', this._onVisibilityChange);
    this._reducedMotionQuery?.removeEventListener?.('change', this._onReducedMotionChange);
    this._resizeObserver?.disconnect();

    this.controls.removeEventListener('start', this._onControlsStart);
    this.controls.dispose();

    this.shadowPlane.geometry.dispose();
    this.shadowPlane.material.dispose();
    this.shadowTex.dispose();

    this.floor.geometry.dispose();
    this.floor.material.dispose();

    this.keyLight.shadow?.map?.dispose?.();
    this.scene.environment = null;
    this.envRT?.dispose();

    this.renderer.dispose();
    this.resetInteractionState();
  }
}
