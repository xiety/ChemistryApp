import { Service, signal, linkedSignal, computed, inject, DestroyRef } from '@angular/core';
import { OrbitalMathService, OrbitalGroup, QuantumState, OrbitalPreset } from './orbital-math.service';
import { DEFAULT_SETTINGS, ColorTheme } from './orbital-rendering.service';

@Service()
export class OrbitalStateService {
    private mathService = inject(OrbitalMathService);
    private destroyRef = inject(DestroyRef);

    n = signal(2);
    l = linkedSignal<number, number>({
        source: this.n,
        computation: (currentN, previous) => Math.min(previous?.value ?? 1, currentN - 1)
    });
    m = linkedSignal<number, number>({
        source: this.l,
        computation: (currentL, previous) => Math.min(Math.max(previous?.value ?? 0, -currentL), currentL)
    });

    currentState = computed<QuantumState>(() => ({
        n: this.n(),
        l: this.l(),
        m: this.m()
    }));

    resolution = signal(DEFAULT_SETTINGS.resolution);
    glow = signal(DEFAULT_SETTINGS.glow);
    opacity = signal(DEFAULT_SETTINGS.opacity);
    rayStepCount = signal(DEFAULT_SETTINGS.rayStepCount);
    surfaceThreshold = signal(DEFAULT_SETTINGS.threshold);
    dithering = signal(DEFAULT_SETTINGS.dithering);
    colorTheme = signal<ColorTheme>(DEFAULT_SETTINGS.colorTheme);
    showCloud = signal(DEFAULT_SETTINGS.showCloud);
    showIsoLines = signal(DEFAULT_SETTINGS.showIsoLines);
    showSurface = signal(DEFAULT_SETTINGS.showSurface);
    showMesh = signal(DEFAULT_SETTINGS.showMesh);
    showParticles = signal(DEFAULT_SETTINGS.showParticles);
    showSlicePlane = signal(DEFAULT_SETTINGS.showSlicePlane);
    particleCount = signal(DEFAULT_SETTINGS.particleCount);
    particleSize = signal(DEFAULT_SETTINGS.particleSize);
    particleShimmer = signal(DEFAULT_SETTINGS.particleShimmer);
    spinCurrent = signal(DEFAULT_SETTINGS.spinCurrent);
    wireframe = signal(DEFAULT_SETTINGS.wireframe);
    showStats = signal(DEFAULT_SETTINGS.showStats);
    sliceX = signal(DEFAULT_SETTINGS.sliceX);
    sliceY = signal(DEFAULT_SETTINGS.sliceY);
    sliceZ = signal(DEFAULT_SETTINGS.sliceZ);
    contourDensity = signal(DEFAULT_SETTINGS.contourDensity);
    rotationSpeed = signal(DEFAULT_SETTINGS.rotationSpeed);
    autoRotate = signal(true);
    showControls = signal(true);
    activeTab = signal<'orbitals' | 'rendering'>('orbitals');
    isFullscreen = signal(false);
    orbitalGroups = signal<OrbitalGroup[]>(this.mathService.getOrbitalGroups());

    constructor() {
        const onFullscreenChange = () => {
            this.isFullscreen.set(!!document.fullscreenElement);
        };
        document.addEventListener('fullscreenchange', onFullscreenChange);
        this.destroyRef.onDestroy(() => {
            document.removeEventListener('fullscreenchange', onFullscreenChange);
        });
    }

    selectPreset(p: OrbitalPreset) {
        this.n.set(p.n);
        this.l.set(p.l);
        this.m.set(p.m);
    }

    isPresetActive(p: OrbitalPreset) {
        return this.n() === p.n && this.l() === p.l && this.m() === p.m;
    }

    toggleFullScreen() {
        if (!document.fullscreenElement) {
            document.documentElement.requestFullscreen().catch(err => console.error(err));
        } else {
            if (document.exitFullscreen) {
                document.exitFullscreen().catch(err => console.error(err));
            }
        }
    }
}
