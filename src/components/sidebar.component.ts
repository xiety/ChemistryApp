import { Component, inject } from '@angular/core';
import { SliderComponent } from './slider.component';
import { SwitchComponent } from './switch.component';
import { OrbitalStateService } from '../services/orbital-state.service';
import { ORBITAL_LABELS } from '../services/orbital-math.service';
import { ColorTheme } from '../services/orbital-rendering.service';

@Component({
  selector: 'app-sidebar',
  imports: [SliderComponent, SwitchComponent],
  templateUrl: './sidebar.component.html',
  styleUrl: './sidebar.component.css'
})
export class SidebarComponent {
  state = inject(OrbitalStateService);

  readonly colorThemes: { value: ColorTheme; label: string }[] = [
    { value: ColorTheme.Phase, label: 'Phase' },
    { value: ColorTheme.Heatmap, label: 'Heatmap' },
    { value: ColorTheme.Rainbow, label: 'Rainbow' }
  ];

  formatInt = (v: number) => v.toFixed(0);
  formatFloat1 = (v: number) => v.toFixed(1);
  formatFloat2 = (v: number) => v.toFixed(2);
  formatCount = (v: number) => `${(v / 1000).toFixed(0)}k`;

  formatL = (v: number) => {
    const label = ORBITAL_LABELS[v] || '?';
    return `${v} (${label})`;
  };

  getOrbitalTypeClass(l: number): string {
    const label = ORBITAL_LABELS[l];
    if (label && ['s', 'p', 'd', 'f'].includes(label)) {
      return `type-${label}`;
    }
    return '';
  }

  toggleCloud() { this.state.showCloud.update(v => !v); }
  toggleIsoLines() { this.state.showIsoLines.update(v => !v); }
  toggleSurface() { this.state.showSurface.update(v => !v); }
  toggleMesh() { this.state.showMesh.update(v => !v); }
  toggleParticles() { this.state.showParticles.update(v => !v); }
  toggleSlicePlane() { this.state.showSlicePlane.update(v => !v); }
}
