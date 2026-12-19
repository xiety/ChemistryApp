import { Service, inject, DestroyRef } from '@angular/core';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { MarchingCubes } from 'three/addons/objects/MarchingCubes.js';

import CustomShaderMaterial from 'three-custom-shader-material/vanilla';
import Stats from 'three/addons/libs/stats.module.js';
import { VERTEX_SHADER, FRAGMENT_SHADER } from '../shaders/orbital.shaders';
import { MESH_VERTEX_SHADER, MESH_FRAGMENT_SHADER } from '../shaders/csm.shaders';
import {
  PARTICLE_VERTEX_SHADER,
  PARTICLE_FRAGMENT_SHADER,
  SLICE_VERTEX_SHADER,
  SLICE_FRAGMENT_SHADER,
  SIM_VERTEX_SHADER,
  SIM_INIT_FRAGMENT_SHADER,
  SIM_ADVECT_FRAGMENT_SHADER
} from '../shaders/particle.shaders';
import { OrbitalMathService, QuantumState } from './orbital-math.service';

THREE.ColorManagement.enabled = false;

export enum ColorTheme {
  Phase = 0,
  Heatmap = 1,
  Rainbow = 2
}

const CURRENT_QUANTUM_KEYS = ['uL', 'uM', 'uScale', 'uAngNorm', 'uMaxRad'] as const;
const PREV_QUANTUM_KEYS = ['uPrevL', 'uPrevM', 'uPrevScale', 'uPrevAngNorm', 'uPrevMaxRad'] as const;
const MAX_RAD_MULT = 1.74;
const BASELINE_PARTICLE_COUNT = 35000.0;

export interface RenderSettings {
  state: QuantumState;
  glow: number;
  colorTheme: ColorTheme;
  showIsoLines: boolean;
  showSurface: boolean;
  showCloud: boolean;
  showMesh: boolean;
  showParticles: boolean;
  showSlicePlane: boolean;
  particleCount: number;
  particleSize: number;
  particleShimmer: number;
  spinCurrent: number;
  wireframe: boolean;
  showStats: boolean;
  contourDensity: number;
  rotationSpeed: number;
  sliceX: number;
  sliceY: number;
  sliceZ: number;
  threshold: number;
  dithering: number;
  resolution: number;
  opacity: number;
  rayStepCount: number;
}

export const DEFAULT_SETTINGS: RenderSettings = {
  state: { n: 2, l: 1, m: 0 },
  glow: 1.5,
  colorTheme: ColorTheme.Phase,
  showIsoLines: false,
  showSurface: true,
  showCloud: false,
  showMesh: false,
  showParticles: false,
  showSlicePlane: false,
  particleCount: 45000,
  particleSize: 1.8,
  particleShimmer: 0.45,
  spinCurrent: 0.0,
  wireframe: false,
  showStats: true,
  contourDensity: 50,
  rotationSpeed: 0.5,
  sliceX: 1.0,
  sliceY: 1.0,
  sliceZ: 1.0,
  threshold: 0.15,
  dithering: 0.0,
  resolution: 128,
  opacity: 1.0,
  rayStepCount: 96
};

interface SlicePlaneEntry {
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  axis: 'x' | 'y' | 'z';
}

interface ParticleLayer {
  points: THREE.Points;
  geometry: THREE.BufferGeometry;
  material: THREE.ShaderMaterial;
  count: number;
  stateKey: string;
}

@Service()
export class OrbitalRenderingService {
  private mathService = inject(OrbitalMathService);
  private destroyRef = inject(DestroyRef);

  private scene!: THREE.Scene;
  private camera!: THREE.PerspectiveCamera;
  private renderer!: THREE.WebGLRenderer;
  private controls!: OrbitControls;

  private stats!: Stats;
  private volMaterial!: THREE.ShaderMaterial;
  private volMesh!: THREE.Mesh;

  private marchingCubes?: MarchingCubes;
  private meshMaterial?: THREE.ShaderMaterial;
  private volumeTexture?: THREE.Data3DTexture;

  private currParticles?: ParticleLayer;
  private prevParticles?: ParticleLayer;

  private simScene?: THREE.Scene;
  private simCamera?: THREE.OrthographicCamera;
  private simQuad?: THREE.Mesh;
  private simInitMaterial?: THREE.ShaderMaterial;
  private simAdvectMaterial?: THREE.ShaderMaterial;
  private simRTs?: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
  private simTexSize = 0;
  private simTexType: THREE.TextureDataType = THREE.FloatType;
  private simReadIdx = 0;
  private hasSimState = false;
  private spinCurrent = DEFAULT_SETTINGS.spinCurrent;

  private slicePlaneGeometry?: THREE.PlaneGeometry;
  private slicePlanes: SlicePlaneEntry[] = [];

  private gradientMaps: Partial<Record<ColorTheme, THREE.DataTexture>> = {};

  private radialTextureCurr!: THREE.DataTexture;
  private radialTexturePrev!: THREE.DataTexture;
  private readonly RADIAL_SAMPLES = 4096;

  private animationFrameId = 0;
  private startTime = 0;
  private lastFrameTime = 0;
  private isInitialized = false;
  private targetState: QuantumState = { n: 2, l: 1, m: 0 };
  private transitionStartTime = 0;
  private isTransitioning = false;
  private readonly transitionDuration = 1000;
  private pixelRatio = 1;

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.dispose();
    });
  }

  init(container: HTMLElement, width: number, height: number) {
    if (this.isInitialized) return;
    this.startTime = performance.now();
    this.initStats(container);
    this.initScene(container, width, height);
    this.generateGradientMaps();
    this.initRadialTextures();
    this.setupLights();
    this.setupProceduralBox();
    this.setupParticles();
    this.setupSimulation();
    this.setupSlicePlanes();
    this.isInitialized = true;
    this.resize(width, height);
  }

  start() {
    if (!this.animationFrameId) {
      this.startTime = performance.now();
      this.lastFrameTime = this.startTime;
      this.animate();
    }
  }

  async precompileAsync() {
    if (!this.renderer || !this.scene || !this.camera) return;
    const supported = this.renderer.getContext().getSupportedExtensions();
    if (supported && supported.includes('KHR_parallel_shader_compile')) {
      await this.renderer.compileAsync(this.scene, this.camera);
    } else {
      this.renderer.compile(this.scene, this.camera);
    }
  }

  private initStats(container: HTMLElement) {
    this.stats = new Stats();
    this.stats.dom.style.position = 'absolute';
    this.stats.dom.style.top = '10px';
    this.stats.dom.style.left = '10px';
    this.stats.dom.style.zIndex = '100';
    container.parentElement?.appendChild(this.stats.dom);
  }

  private initScene(container: HTMLElement, width: number, height: number) {
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(50, width / height, 0.1, 100);
    this.camera.position.set(0, 0, 3);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      preserveDrawingBuffer: false,
      powerPreference: "high-performance"
    });
    this.renderer.setClearColor(0x000000, 1);
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.05;
    this.controls.minDistance = 0;
    this.controls.maxDistance = 40;
    this.controls.autoRotate = true;

    const exts = this.renderer.getContext().getSupportedExtensions();
    this.simTexType = exts && exts.includes('EXT_color_buffer_float') ? THREE.FloatType : THREE.HalfFloatType;
  }

  private createRadialTexture(): THREE.DataTexture {
    const tex = new THREE.DataTexture(
      new Float32Array(this.RADIAL_SAMPLES),
      this.RADIAL_SAMPLES,
      1,
      THREE.RedFormat,
      THREE.FloatType
    );
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.needsUpdate = true;
    return tex;
  }

  private initRadialTextures() {
    this.radialTextureCurr = this.createRadialTexture();
    this.radialTexturePrev = this.createRadialTexture();
  }

  updateData(data: Float32Array, res: number, threshold: number) {
    if (!this.isInitialized) return;

    this.ensureMarchingCubes();

    const texture = this.volumeTexture!;
    const material = this.meshMaterial!;
    const cubes = this.marchingCubes!;

    if (texture.image.width !== res) {
      texture.dispose();
      this.volumeTexture = new THREE.Data3DTexture(data, res, res, res);
      this.volumeTexture.format = THREE.RedFormat;
      this.volumeTexture.type = THREE.FloatType;
      this.volumeTexture.minFilter = THREE.LinearFilter;
      this.volumeTexture.magFilter = THREE.LinearFilter;
      this.volumeTexture.needsUpdate = true;
      if (material.uniforms) {
        material.uniforms['uVolume'].value = this.volumeTexture;
      }
    } else {
      texture.image.data = data;
      texture.needsUpdate = true;
    }

    cubes.init(res);

    const meshOffset = 1.0 / res;
    cubes.position.set(meshOffset, meshOffset, meshOffset);
    const texOffset = 0.5 / res;

    if (material.uniforms) {
      material.uniforms['uTexOffset'].value = texOffset;
    }

    const field = cubes.field;

    for (let i = 0; i < data.length; i++) {
      field[i] = Math.abs(data[i]);
    }

    cubes.isolation = threshold;
    cubes.update();
  }

  updateSettings(s: RenderSettings) {
    if (!this.isInitialized || !this.volMaterial) return;
    this.spinCurrent = s.spinCurrent;
    this.updateStateLogic(s.state);
    this.updateUniforms(s);
    this.updateMeshVisibility(s);
    this.updateControls(s.rotationSpeed);

    if (this.stats) {
      this.stats.dom.style.display = s.showStats ? 'block' : 'none';
    }
  }

  private updateStateLogic(newState: QuantumState) {
    if (newState.n !== this.targetState.n ||
      newState.l !== this.targetState.l ||
      newState.m !== this.targetState.m) {

      const u = this.volMaterial.uniforms;

      u['uPrevL'].value = u['uL'].value;
      u['uPrevM'].value = u['uM'].value;
      u['uPrevScale'].value = u['uScale'].value;
      u['uPrevAngNorm'].value = u['uAngNorm'].value;
      u['uPrevMaxRad'].value = u['uMaxRad'].value;

      this.radialTexturePrev.image.data!.set(this.radialTextureCurr.image.data!);
      this.radialTexturePrev.needsUpdate = true;

      this.targetState = { ...newState };
      const norms = this.mathService.getNormalizationConstants(this.targetState);

      const maxRad = norms.boxScale * MAX_RAD_MULT;

      const radialData = this.mathService.generateRadialBuffer(
        this.targetState,
        this.RADIAL_SAMPLES,
        maxRad,
        norms.radNorm
      );

      this.radialTextureCurr.image.data!.set(radialData);
      this.radialTextureCurr.needsUpdate = true;

      u['uL'].value = this.targetState.l;
      u['uM'].value = this.targetState.m;
      u['uScale'].value = norms.boxScale;
      u['uAngNorm'].value = norms.angNorm;
      u['uMaxRad'].value = maxRad;

      u['uMix'].value = 0.0;

      for (const entry of this.slicePlanes) {
        this.copyQuantumUniforms(entry.material.uniforms, true, 0.0);
      }
      for (const layer of this.getParticleLayers()) {
        this.copyQuantumUniforms(layer.material.uniforms, true, 0.0);
      }

      this.transitionStartTime = performance.now();
      this.isTransitioning = true;
    }
  }

  private getParticleLayers(): ParticleLayer[] {
    const layers: ParticleLayer[] = [];
    if (this.currParticles) layers.push(this.currParticles);
    if (this.prevParticles) layers.push(this.prevParticles);
    return layers;
  }

  private setParticleUniform(name: string, value: unknown) {
    for (const layer of this.getParticleLayers()) {
      layer.material.uniforms[name].value = value;
    }
  }

  private computeParticleAlphaScale(count: number): number {
    return Math.pow(BASELINE_PARTICLE_COUNT / Math.max(count, 5000.0), 0.36);
  }

  private createQuantumUniforms(includePrev: boolean): Record<string, THREE.IUniform> {
    const vu = this.volMaterial.uniforms;
    const set: Record<string, THREE.IUniform> = {
      uL: { value: vu['uL'].value },
      uM: { value: vu['uM'].value },
      uScale: { value: vu['uScale'].value },
      uAngNorm: { value: vu['uAngNorm'].value },
      uMaxRad: { value: vu['uMaxRad'].value },
      uRadialMap: { value: this.radialTextureCurr }
    };
    if (includePrev) {
      set['uPrevL'] = { value: vu['uPrevL'].value };
      set['uPrevM'] = { value: vu['uPrevM'].value };
      set['uPrevScale'] = { value: vu['uPrevScale'].value };
      set['uPrevAngNorm'] = { value: vu['uPrevAngNorm'].value };
      set['uPrevMaxRad'] = { value: vu['uPrevMaxRad'].value };
      set['uPrevRadialMap'] = { value: this.radialTexturePrev };
    }
    return set;
  }

  private copyQuantumUniforms(target: Record<string, THREE.IUniform>, includePrev: boolean, mixValue?: number) {
    const vu = this.volMaterial.uniforms;
    for (const key of CURRENT_QUANTUM_KEYS) {
      target[key].value = vu[key].value;
    }
    target['uRadialMap'].value = this.radialTextureCurr;
    if (includePrev) {
      for (const key of PREV_QUANTUM_KEYS) {
        target[key].value = vu[key].value;
      }
      target['uPrevRadialMap'].value = this.radialTexturePrev;
    }
    if (mixValue !== undefined) {
      target['uMix'].value = mixValue;
    }
  }

  private updateUniforms(s: RenderSettings) {
    const u = this.volMaterial.uniforms;
    const map = this.gradientMaps[s.colorTheme] ?? this.gradientMaps[ColorTheme.Phase];
    if (!map) return;
    const useAbs = s.colorTheme === ColorTheme.Heatmap || s.colorTheme === ColorTheme.Rainbow ? 1.0 : 0.0;

    u['uGlow'].value = s.glow;
    u['uGradientMap'].value = map;
    u['uUseAbsoluteVal'].value = useAbs;
    u['uIsoLines'].value = s.showIsoLines ? 1.0 : 0.0;
    u['uShowCloud'].value = s.showCloud ? 1.0 : 0.0;
    u['uShowSurface'].value = s.showSurface ? 1.0 : 0.0;
    u['uContourFreq'].value = s.contourDensity;
    u['uSliceX'].value = s.sliceX;
    u['uSliceY'].value = s.sliceY;
    u['uSliceZ'].value = s.sliceZ;
    u['uDithering'].value = s.dithering;
    u['uThreshold'].value = s.threshold;
    u['uOpacity'].value = s.opacity;
    u['uRaySteps'].value = s.rayStepCount;

    if (this.meshMaterial && this.meshMaterial.uniforms) {
      this.meshMaterial.uniforms['uGradientMap'].value = map;
      this.meshMaterial.uniforms['uUseAbsoluteVal'].value = useAbs;
      this.meshMaterial.uniforms['uSliceX'].value = s.sliceX;
      this.meshMaterial.uniforms['uSliceY'].value = s.sliceY;
      this.meshMaterial.uniforms['uSliceZ'].value = s.sliceZ;
      this.meshMaterial.opacity = s.opacity;
      this.meshMaterial.wireframe = s.wireframe;
    }

    const alphaScale = this.computeParticleAlphaScale(s.particleCount);
    for (const layer of this.getParticleLayers()) {
      const pu = layer.material.uniforms;
      pu['uGradientMap'].value = map;
      pu['uUseAbsoluteVal'].value = useAbs;
      pu['uGlow'].value = s.glow;
      pu['uOpacity'].value = s.opacity;
      pu['uPointSize'].value = s.particleSize;
      pu['uShimmer'].value = s.particleShimmer;
      pu['uPixelRatio'].value = this.pixelRatio;
      pu['uSliceX'].value = s.sliceX;
      pu['uSliceY'].value = s.sliceY;
      pu['uSliceZ'].value = s.sliceZ;
      pu['uAlphaScale'].value = alphaScale;
    }

    this.updateSlicePlanes(s, map, useAbs);
  }

  private updateSlicePlanes(s: RenderSettings, map: THREE.DataTexture, useAbs: number) {
    const hasAnySlice = s.sliceX < 0.99 || s.sliceY < 0.99 || s.sliceZ < 0.99;

    for (const entry of this.slicePlanes) {
      const su = entry.material.uniforms;
      su['uGradientMap'].value = map;
      su['uUseAbsoluteVal'].value = useAbs;
      su['uOpacity'].value = s.opacity;
      su['uContourFreq'].value = s.contourDensity;
      su['uGlow'].value = s.glow;
      su['uSliceX'].value = s.sliceX;
      su['uSliceY'].value = s.sliceY;
      su['uSliceZ'].value = s.sliceZ;

      if (!s.showSlicePlane) {
        entry.mesh.visible = false;
        continue;
      }

      if (hasAnySlice) {
        if (entry.axis === 'x') {
          entry.mesh.visible = s.sliceX < 0.99;
          entry.mesh.position.set(s.sliceX, 0, 0);
          su['uPlaneOffset'].value = s.sliceX;
        } else if (entry.axis === 'y') {
          entry.mesh.visible = s.sliceY < 0.99;
          entry.mesh.position.set(0, s.sliceY, 0);
          su['uPlaneOffset'].value = s.sliceY;
        } else {
          entry.mesh.visible = s.sliceZ < 0.99;
          entry.mesh.position.set(0, 0, s.sliceZ);
          su['uPlaneOffset'].value = s.sliceZ;
        }
      } else {
        entry.mesh.visible = entry.axis === 'y';
        if (entry.axis === 'y') {
          entry.mesh.position.set(0, 0, 0);
          su['uPlaneOffset'].value = 0.0;
        }
      }
    }
  }

  private updateMeshVisibility(s: RenderSettings) {
    const showVol = s.showCloud || s.showIsoLines || s.showSurface;
    this.volMesh.visible = showVol;

    if (s.showMesh) {
      this.ensureMarchingCubes();
    }

    if (this.marchingCubes) {
      this.marchingCubes.visible = s.showMesh;
      if (Math.abs(this.marchingCubes.isolation - s.threshold) > 0.001) {
        this.marchingCubes.isolation = s.threshold;
        if (s.showMesh) this.marchingCubes.update();
      }
    }

    if (this.currParticles && this.prevParticles) {
      this.currParticles.points.visible = s.showParticles;
      if (s.showParticles) {
        const key = `${s.state.n}:${s.state.l}:${s.state.m}:${s.particleCount}`;
        if (key !== this.currParticles.stateKey) {
          this.syncParticles(s.state, s.particleCount, key);
        }
        this.prevParticles.points.visible = this.isTransitioning && this.prevParticles.count > 0;
      } else {
        this.prevParticles.points.visible = false;
      }
    }
  }

  private buildUvBuffer(count: number, texSize: number): Float32Array {
    const uvs = new Float32Array(count * 2);
    const inv = 1.0 / texSize;
    for (let i = 0; i < count; i++) {
      uvs[i * 2] = ((i % texSize) + 0.5) * inv;
      uvs[i * 2 + 1] = (Math.floor(i / texSize) + 0.5) * inv;
    }
    return uvs;
  }

  private writeLayerBuffers(layer: ParticleLayer, positions: Float32Array, seeds: Float32Array) {
    const geom = layer.geometry;
    const count = seeds.length;
    const texSize = Math.max(1, Math.ceil(Math.sqrt(count)));
    if (layer.count === count && geom.getAttribute('position') && geom.getAttribute('aSeed') && geom.getAttribute('aUv')) {
      const posAttr = geom.getAttribute('position') as THREE.BufferAttribute;
      const seedAttr = geom.getAttribute('aSeed') as THREE.BufferAttribute;
      (posAttr.array as Float32Array).set(positions);
      (seedAttr.array as Float32Array).set(seeds);
      posAttr.needsUpdate = true;
      seedAttr.needsUpdate = true;
    } else {
      geom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
      geom.setAttribute('aSeed', new THREE.BufferAttribute(new Float32Array(seeds), 1));
      geom.setAttribute('aUv', new THREE.BufferAttribute(this.buildUvBuffer(count, texSize), 2));
      layer.count = count;
    }
    geom.computeBoundingSphere();
  }

  private syncParticles(state: QuantumState, count: number, key: string) {
    if (!this.currParticles || !this.prevParticles) return;

    const curr = this.currParticles;
    const prev = this.prevParticles;

    const orbitalPrefix = `${state.n}:${state.l}:${state.m}:`;
    const orbitalChanged = curr.stateKey !== '' && !curr.stateKey.startsWith(orbitalPrefix);

    if (orbitalChanged && this.isTransitioning) {
      const oldPos = curr.geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
      const oldSeed = curr.geometry.getAttribute('aSeed') as THREE.BufferAttribute | undefined;
      if (oldPos && oldSeed) {
        this.writeLayerBuffers(prev, oldPos.array as Float32Array, oldSeed.array as Float32Array);
        prev.stateKey = curr.stateKey;
      }
    } else if (!this.isTransitioning) {
      prev.points.visible = false;
    }

    const samples = this.mathService.generateParticleSamples(state, count);
    this.writeLayerBuffers(curr, samples.positions, samples.seeds);

    const mixValue = this.isTransitioning ? undefined : 1.0;
    const alphaScale = this.computeParticleAlphaScale(count);
    for (const layer of this.getParticleLayers()) {
      this.copyQuantumUniforms(layer.material.uniforms, true, mixValue);
      layer.material.uniforms['uAlphaScale'].value = alphaScale;
    }

    this.initSimulation(samples.positions, count);

    curr.stateKey = key;
  }

  private updateControls(speed: number) {
    if (Math.abs(speed) > 0.01) {
      this.controls.autoRotate = true;
      this.controls.autoRotateSpeed = speed * 5.0;
    } else {
      this.controls.autoRotate = false;
    }
  }

  resize(width: number, height: number) {
    if (!this.isInitialized) return;
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setSize(width, height);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.setParticleUniform('uPixelRatio', this.pixelRatio);
  }

  private generateGradientMaps() {
    this.gradientMaps[ColorTheme.Phase] = this.createCanvasGradient([
      { offset: 0.00, color: '#ff3232' },
      { offset: 0.50, color: '#ff3232' },
      { offset: 0.50, color: '#3296ff' },
      { offset: 1.00, color: '#3296ff' },
    ], THREE.NearestFilter);

    this.gradientMaps[ColorTheme.Heatmap] = this.createCanvasGradient([
      { offset: 0.0, color: '#000000' },
      { offset: 0.3, color: '#aa0000' },
      { offset: 0.6, color: '#ffcc00' },
      { offset: 1.0, color: '#ffffff' },
    ], THREE.LinearFilter);

    this.gradientMaps[ColorTheme.Rainbow] = this.createCanvasGradient([
      { offset: 0.00, color: '#2e1065' },
      { offset: 0.18, color: '#2563eb' },
      { offset: 0.36, color: '#06b6d4' },
      { offset: 0.54, color: '#22c55e' },
      { offset: 0.72, color: '#facc15' },
      { offset: 0.86, color: '#f97316' },
      { offset: 1.00, color: '#ef4444' },
    ], THREE.LinearFilter);
  }

  private createCanvasGradient(stops: { offset: number; color: string; }[], filter: THREE.MagnificationTextureFilter): THREE.DataTexture {
    const width = 256;
    const height = 1;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return new THREE.DataTexture(new Uint8Array(4), 1, 1);
    const gradient = ctx.createLinearGradient(0, 0, width, 0);
    stops.forEach(stop => gradient.addColorStop(stop.offset, stop.color));
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);
    const imageData = ctx.getImageData(0, 0, width, height);
    const tex = new THREE.DataTexture(new Uint8Array(imageData.data), width, height, THREE.RGBAFormat);
    tex.needsUpdate = true;
    tex.minFilter = filter;
    tex.magFilter = filter;
    return tex;
  }

  private setupLights() {
    const ambLight = new THREE.AmbientLight(0xffffff, 1.0);
    this.scene.add(ambLight);

    const dirLight = new THREE.DirectionalLight(0xffffff, 3.0);
    dirLight.position.set(5, 10, 7);
    this.scene.add(dirLight);

    const pointLight = new THREE.PointLight(0xffffff, 5.0, 20);
    pointLight.position.set(-5, -5, 5);
    this.scene.add(pointLight);
  }

  private setupProceduralBox() {
    const geometry = new THREE.BoxGeometry(2, 2, 2);
    const initialNorms = this.mathService.getNormalizationConstants({ n: 2, l: 1, m: 0 });
    const maxRad = initialNorms.boxScale * MAX_RAD_MULT;

    const radialData = this.mathService.generateRadialBuffer(
      { n: 2, l: 1, m: 0 },
      this.RADIAL_SAMPLES,
      maxRad,
      initialNorms.radNorm
    );
    this.radialTextureCurr.image.data!.set(radialData);
    this.radialTextureCurr.needsUpdate = true;
    this.radialTexturePrev.image.data!.set(radialData);
    this.radialTexturePrev.needsUpdate = true;

    this.volMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uCameraPos: { value: this.camera.position },
        uGlow: { value: DEFAULT_SETTINGS.glow },
        uGradientMap: { value: this.gradientMaps[0] },
        uUseAbsoluteVal: { value: 0.0 },
        uIsoLines: { value: 0.0 },
        uShowCloud: { value: 0.0 },
        uShowSurface: { value: 1.0 },
        uContourFreq: { value: DEFAULT_SETTINGS.contourDensity },
        uSliceX: { value: DEFAULT_SETTINGS.sliceX },
        uSliceY: { value: DEFAULT_SETTINGS.sliceY },
        uSliceZ: { value: DEFAULT_SETTINGS.sliceZ },
        uDithering: { value: DEFAULT_SETTINGS.dithering },
        uThreshold: { value: DEFAULT_SETTINGS.threshold },
        uOpacity: { value: DEFAULT_SETTINGS.opacity },
        uRaySteps: { value: DEFAULT_SETTINGS.rayStepCount },

        uL: { value: 1 },
        uM: { value: 0 },
        uScale: { value: initialNorms.boxScale },
        uAngNorm: { value: initialNorms.angNorm },
        uMaxRad: { value: maxRad },
        uRadialMap: { value: this.radialTextureCurr },

        uPrevL: { value: 1 },
        uPrevM: { value: 0 },
        uPrevScale: { value: initialNorms.boxScale },
        uPrevAngNorm: { value: initialNorms.angNorm },
        uPrevMaxRad: { value: maxRad },
        uPrevRadialMap: { value: this.radialTexturePrev },

        uMix: { value: 1.0 }
      },
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      transparent: true,
      side: THREE.BackSide,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor
    });

    this.volMesh = new THREE.Mesh(geometry, this.volMaterial);
    this.volMesh.renderOrder = -1;
    this.scene.add(this.volMesh);
  }

  private ensureMarchingCubes() {
    if (this.marchingCubes) return;
    this.setupMarchingCubes();
  }

  private setupMarchingCubes() {
    const size = DEFAULT_SETTINGS.resolution;
    const data = new Float32Array(size * size * size);

    this.volumeTexture = new THREE.Data3DTexture(data, size, size, size);
    this.volumeTexture.format = THREE.RedFormat;
    this.volumeTexture.type = THREE.FloatType;
    this.volumeTexture.minFilter = THREE.LinearFilter;
    this.volumeTexture.magFilter = THREE.LinearFilter;
    this.volumeTexture.needsUpdate = true;

    this.meshMaterial = new CustomShaderMaterial({
      baseMaterial: THREE.MeshStandardMaterial,
      vertexShader: MESH_VERTEX_SHADER,
      fragmentShader: MESH_FRAGMENT_SHADER,
      uniforms: {
        uGradientMap: { value: this.gradientMaps[0] },
        uUseAbsoluteVal: { value: 0.0 },
        uVolume: { value: this.volumeTexture },
        uTexOffset: { value: 0.0 },
        uSliceX: { value: 1.0 },
        uSliceY: { value: 1.0 },
        uSliceZ: { value: 1.0 }
      },
      metalness: 0.0,
      roughness: 0.5,
      transparent: true,
      depthWrite: true,
      opacity: DEFAULT_SETTINGS.opacity,
      side: THREE.DoubleSide,
      flatShading: false,
      wireframe: DEFAULT_SETTINGS.wireframe
    }) as THREE.Material as THREE.ShaderMaterial;

    this.marchingCubes = new MarchingCubes(size, this.meshMaterial, false, false, 200000);
    this.marchingCubes.visible = false;
    this.marchingCubes.renderOrder = 1;

    this.scene.add(this.marchingCubes);
  }

  private createParticleLayer(isPrev: boolean): ParticleLayer {
    const geometry = new THREE.BufferGeometry();
    const material = new THREE.ShaderMaterial({
      uniforms: {
        uSimTex: { value: null },
        uUseSim: { value: 0.0 },
        uTime: { value: 0.0 },
        uMix: { value: 1.0 },
        uIsPrev: { value: isPrev ? 1.0 : 0.0 },
        uPointSize: { value: DEFAULT_SETTINGS.particleSize },
        uPixelRatio: { value: this.pixelRatio },
        uShimmer: { value: DEFAULT_SETTINGS.particleShimmer },
        uSliceX: { value: DEFAULT_SETTINGS.sliceX },
        uSliceY: { value: DEFAULT_SETTINGS.sliceY },
        uSliceZ: { value: DEFAULT_SETTINGS.sliceZ },
        uGradientMap: { value: this.gradientMaps[ColorTheme.Phase] },
        uUseAbsoluteVal: { value: 0.0 },
        uOpacity: { value: DEFAULT_SETTINGS.opacity },
        uGlow: { value: DEFAULT_SETTINGS.glow },
        uAlphaScale: { value: 1.0 },
        ...this.createQuantumUniforms(true)
      },
      vertexShader: PARTICLE_VERTEX_SHADER,
      fragmentShader: PARTICLE_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });

    const points = new THREE.Points(geometry, material);
    points.visible = false;
    points.frustumCulled = false;
    points.renderOrder = isPrev ? 1 : 2;
    this.scene.add(points);

    return { points, geometry, material, count: 0, stateKey: '' };
  }

  private setupParticles() {
    this.currParticles = this.createParticleLayer(false);
    this.prevParticles = this.createParticleLayer(true);
  }

  private setupSimulation() {
    this.simScene = new THREE.Scene();
    this.simCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    this.simInitMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uInitTex: { value: null },
        ...this.createQuantumUniforms(false)
      },
      vertexShader: SIM_VERTEX_SHADER,
      fragmentShader: SIM_INIT_FRAGMENT_SHADER,
      depthTest: false,
      depthWrite: false
    });

    this.simAdvectMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uSimTex: { value: null },
        uDt: { value: 0.0 },
        uSpinStrength: { value: DEFAULT_SETTINGS.spinCurrent },
        ...this.createQuantumUniforms(false)
      },
      vertexShader: SIM_VERTEX_SHADER,
      fragmentShader: SIM_ADVECT_FRAGMENT_SHADER,
      depthTest: false,
      depthWrite: false
    });

    const quadGeo = new THREE.PlaneGeometry(2, 2);
    this.simQuad = new THREE.Mesh(quadGeo, this.simInitMaterial);
    this.simQuad.frustumCulled = false;
    this.simScene.add(this.simQuad);
  }

  private ensureSimTargets(texSize: number) {
    if (this.simRTs && this.simTexSize === texSize) return;
    if (this.simRTs) {
      this.simRTs[0].dispose();
      this.simRTs[1].dispose();
    }
    const opts: THREE.RenderTargetOptions = {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      format: THREE.RGBAFormat,
      type: this.simTexType,
      depthBuffer: false,
      stencilBuffer: false
    };
    this.simRTs = [
      new THREE.WebGLRenderTarget(texSize, texSize, opts),
      new THREE.WebGLRenderTarget(texSize, texSize, opts)
    ];
    this.simTexSize = texSize;
    this.simReadIdx = 0;
  }

  private renderSimPass(material: THREE.ShaderMaterial, targets: THREE.WebGLRenderTarget[]) {
    if (!this.simScene || !this.simCamera || !this.simQuad) return;
    this.simQuad.material = material;
    const prevRT = this.renderer.getRenderTarget();
    for (const target of targets) {
      this.renderer.setRenderTarget(target);
      this.renderer.render(this.simScene, this.simCamera);
    }
    this.renderer.setRenderTarget(prevRT);
  }

  private initSimulation(positions: Float32Array, count: number) {
    if (!this.simInitMaterial || !this.currParticles) return;

    const texSize = Math.max(1, Math.ceil(Math.sqrt(count)));
    this.ensureSimTargets(texSize);
    if (!this.simRTs) return;

    const data = new Float32Array(texSize * texSize * 4);
    for (let i = 0; i < count; i++) {
      const i3 = i * 3;
      const i4 = i * 4;
      data[i4] = positions[i3];
      data[i4 + 1] = positions[i3 + 1];
      data[i4 + 2] = positions[i3 + 2];
      data[i4 + 3] = 0.0;
    }

    const initTex = new THREE.DataTexture(data, texSize, texSize, THREE.RGBAFormat, THREE.FloatType);
    initTex.minFilter = THREE.NearestFilter;
    initTex.magFilter = THREE.NearestFilter;
    initTex.wrapS = THREE.ClampToEdgeWrapping;
    initTex.wrapT = THREE.ClampToEdgeWrapping;
    initTex.needsUpdate = true;

    const iu = this.simInitMaterial.uniforms;
    iu['uInitTex'].value = initTex;
    this.copyQuantumUniforms(iu, false);

    this.renderSimPass(this.simInitMaterial, this.simRTs);
    initTex.dispose();

    this.simReadIdx = 0;
    this.hasSimState = true;
    this.currParticles.material.uniforms['uSimTex'].value = this.simRTs[0].texture;
    this.currParticles.material.uniforms['uUseSim'].value = 1.0;
  }

  private stepSimulation(dt: number) {
    if (!this.hasSimState || !this.simRTs || !this.simAdvectMaterial || !this.currParticles) return;

    const readRT = this.simRTs[this.simReadIdx];
    const writeIdx = 1 - this.simReadIdx;
    const writeRT = this.simRTs[writeIdx];

    const au = this.simAdvectMaterial.uniforms;
    au['uSimTex'].value = readRT.texture;
    au['uDt'].value = dt;
    au['uSpinStrength'].value = this.spinCurrent;
    this.copyQuantumUniforms(au, false);

    this.renderSimPass(this.simAdvectMaterial, [writeRT]);

    this.simReadIdx = writeIdx;
    this.currParticles.material.uniforms['uSimTex'].value = writeRT.texture;
    this.currParticles.material.uniforms['uUseSim'].value = 1.0;
  }

  private setupSlicePlanes() {
    this.slicePlaneGeometry = new THREE.PlaneGeometry(2, 2);
    const configs: { axis: 'x' | 'y' | 'z'; vec: THREE.Vector3; rot: THREE.Euler }[] = [
      { axis: 'x', vec: new THREE.Vector3(1, 0, 0), rot: new THREE.Euler(0, Math.PI / 2, 0) },
      { axis: 'y', vec: new THREE.Vector3(0, 1, 0), rot: new THREE.Euler(-Math.PI / 2, 0, 0) },
      { axis: 'z', vec: new THREE.Vector3(0, 0, 1), rot: new THREE.Euler(0, 0, 0) }
    ];

    for (const cfg of configs) {
      const material = new THREE.ShaderMaterial({
        uniforms: {
          uGradientMap: { value: this.gradientMaps[0] },
          uUseAbsoluteVal: { value: 0.0 },
          uOpacity: { value: DEFAULT_SETTINGS.opacity },
          uContourFreq: { value: DEFAULT_SETTINGS.contourDensity },
          uGlow: { value: DEFAULT_SETTINGS.glow },
          uTime: { value: 0.0 },
          uSliceX: { value: DEFAULT_SETTINGS.sliceX },
          uSliceY: { value: DEFAULT_SETTINGS.sliceY },
          uSliceZ: { value: DEFAULT_SETTINGS.sliceZ },
          uPlaneAxis: { value: cfg.vec },
          uPlaneOffset: { value: 0.0 },
          ...this.createQuantumUniforms(true),
          uMix: { value: 1.0 }
        },
        vertexShader: SLICE_VERTEX_SHADER,
        fragmentShader: SLICE_FRAGMENT_SHADER,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending
      });

      const mesh = new THREE.Mesh(this.slicePlaneGeometry, material);
      mesh.rotation.copy(cfg.rot);
      mesh.visible = false;
      mesh.renderOrder = 3;
      this.scene.add(mesh);
      this.slicePlanes.push({ mesh, material, axis: cfg.axis });
    }
  }

  private animate = () => {
    this.animationFrameId = requestAnimationFrame(this.animate);

    const now = performance.now();
    const dt = Math.min(Math.max((now - this.lastFrameTime) * 0.001, 0.0), 0.033);
    this.lastFrameTime = now;
    const elapsed = (now - this.startTime) * 0.001;

    if (this.isTransitioning && this.volMaterial) {
      const progress = (now - this.transitionStartTime) / this.transitionDuration;
      let mixValue = 1.0;

      if (progress >= 1.0) {
        this.isTransitioning = false;
      } else {
        mixValue = progress * progress * (3.0 - 2.0 * progress);
      }

      this.volMaterial.uniforms['uMix'].value = mixValue;
      this.setParticleUniform('uMix', mixValue);
      if (this.prevParticles && !this.isTransitioning) {
        this.prevParticles.points.visible = false;
      }
      for (const entry of this.slicePlanes) {
        entry.material.uniforms['uMix'].value = mixValue;
      }
    }

    if (this.currParticles?.points.visible && !this.isTransitioning && this.spinCurrent > 0.001 && this.hasSimState) {
      this.stepSimulation(dt);
    }

    this.setParticleUniform('uTime', elapsed);
    for (const entry of this.slicePlanes) {
      entry.material.uniforms['uTime'].value = elapsed;
    }

    if (this.stats) this.stats.update();

    if (this.controls) this.controls.update();

    if (this.volMaterial) {
      this.volMaterial.uniforms['uCameraPos'].value.copy(this.camera.position);
    }

    this.renderer.render(this.scene, this.camera);
  };

  private dispose() {
    cancelAnimationFrame(this.animationFrameId);
    if (this.controls) this.controls.dispose();
    if (this.renderer) this.renderer.dispose();
    if (this.volMesh) this.volMesh.geometry.dispose();
    if (this.volMaterial) this.volMaterial.dispose();
    if (this.marchingCubes) this.marchingCubes.geometry.dispose();
    if (this.meshMaterial) this.meshMaterial.dispose();
    if (this.currParticles) {
      this.currParticles.material.dispose();
      this.currParticles.geometry.dispose();
    }
    if (this.prevParticles) {
      this.prevParticles.material.dispose();
      this.prevParticles.geometry.dispose();
    }
    if (this.simRTs) {
      this.simRTs[0].dispose();
      this.simRTs[1].dispose();
    }
    if (this.simQuad) this.simQuad.geometry.dispose();
    if (this.simInitMaterial) this.simInitMaterial.dispose();
    if (this.simAdvectMaterial) this.simAdvectMaterial.dispose();
    if (this.slicePlaneGeometry) this.slicePlaneGeometry.dispose();
    for (const entry of this.slicePlanes) {
      entry.material.dispose();
    }
    if (this.volumeTexture) this.volumeTexture.dispose();
    if (this.radialTextureCurr) this.radialTextureCurr.dispose();
    if (this.radialTexturePrev) this.radialTexturePrev.dispose();
    if (this.stats) this.stats.dom.remove();
    Object.values(this.gradientMaps).forEach(t => t?.dispose());
  }
}
