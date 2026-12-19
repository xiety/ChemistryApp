import { QUANTUM_MATH, COMMON_COLOR_FN, INTERPOLATED_WAVEFUNCTION_FN } from './orbital.shaders';

const QUANTUM_UNIFORMS = `
  uniform int uL;
  uniform int uM;
  uniform float uScale;
  uniform float uAngNorm;
  uniform float uMaxRad;
  uniform sampler2D uRadialMap;
`;

const PREV_QUANTUM_UNIFORMS = `
  uniform int uPrevL;
  uniform int uPrevM;
  uniform float uPrevScale;
  uniform float uPrevAngNorm;
  uniform float uPrevMaxRad;
  uniform sampler2D uPrevRadialMap;
`;

export const SIM_VERTEX_SHADER = `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

export const SIM_INIT_FRAGMENT_SHADER = `
  precision highp float;

  uniform sampler2D uInitTex;
  ${QUANTUM_UNIFORMS}

  varying vec2 vUv;

  ${QUANTUM_MATH}

  void main() {
    vec3 p = texture2D(uInitTex, vUv).xyz;
    float psi = getWavefunction(p, uL, uM, uScale, uAngNorm, uRadialMap, uMaxRad);
    gl_FragColor = vec4(p, psi);
  }
`;

export const SIM_ADVECT_FRAGMENT_SHADER = `
  precision highp float;

  uniform sampler2D uSimTex;
  uniform float uDt;
  uniform float uSpinStrength;
  ${QUANTUM_UNIFORMS}

  varying vec2 vUv;

  ${QUANTUM_MATH}

  vec2 evalGradXY(vec3 p) {
    float h = 0.004;
    float inv2h = 0.5 / h;
    float gx = getWavefunction(p + vec3(h, 0.0, 0.0), uL, uM, uScale, uAngNorm, uRadialMap, uMaxRad) -
      getWavefunction(p - vec3(h, 0.0, 0.0), uL, uM, uScale, uAngNorm, uRadialMap, uMaxRad);
    float gy = getWavefunction(p + vec3(0.0, h, 0.0), uL, uM, uScale, uAngNorm, uRadialMap, uMaxRad) -
      getWavefunction(p - vec3(0.0, h, 0.0), uL, uM, uScale, uAngNorm, uRadialMap, uMaxRad);
    return vec2(gx, gy) * inv2h;
  }

  vec3 evalPauliVelocity(vec3 p) {
    float psi = getWavefunction(p, uL, uM, uScale, uAngNorm, uRadialMap, uMaxRad);
    vec2 gradPsi = evalGradXY(p);
    float rho = psi * psi;
    float eps = 0.015;
    vec3 v = (vec3(2.0 * psi * gradPsi.y, -2.0 * psi * gradPsi.x, 0.0) / (rho + eps)) * 0.24;

    float maxSpeed = 0.85;
    float spd = length(v);
    if (spd > maxSpeed) {
      v *= maxSpeed / spd;
    }

    return v;
  }

  void main() {
    vec4 state = texture2D(uSimTex, vUv);
    vec3 p = state.xyz;
    float targetPsi = state.w;

    float dt = uDt * uSpinStrength;
    if (abs(dt) < 1e-6 || abs(targetPsi) < 1e-4) {
      gl_FragColor = state;
      return;
    }

    vec3 v1 = evalPauliVelocity(p);
    vec3 v2 = evalPauliVelocity(p + v1 * (dt * 0.5));
    vec3 nextP = p + v2 * dt;

    float psiNext = getWavefunction(nextP, uL, uM, uScale, uAngNorm, uRadialMap, uMaxRad);
    if (psiNext * targetPsi > 0.0 || abs(targetPsi) > 0.005) {
      vec2 g = evalGradXY(nextP);
      float g2 = dot(g, g);
      if (g2 > 1e-5) {
        vec2 corr = ((psiNext - targetPsi) / (g2 + 1e-4)) * g;
        float cLen = length(corr);
        if (cLen > 0.015) {
          corr *= 0.015 / cLen;
        }
        nextP.xy -= corr;
      }
    }

    float afterPsi = getWavefunction(nextP, uL, uM, uScale, uAngNorm, uRadialMap, uMaxRad);
    if (length(nextP) > 0.99 || afterPsi * targetPsi <= 0.0 || abs(afterPsi) < abs(targetPsi) * 0.25) {
      nextP = p;
    }

    gl_FragColor = vec4(nextP, targetPsi);
  }
`;

export const PARTICLE_VERTEX_SHADER = `
  precision highp float;

  attribute float aSeed;
  attribute vec2 aUv;

  uniform sampler2D uSimTex;
  uniform float uUseSim;

  uniform float uTime;
  uniform float uMix;
  uniform float uIsPrev;
  uniform float uPointSize;
  uniform float uPixelRatio;
  uniform float uShimmer;
  uniform float uSliceX;
  uniform float uSliceY;
  uniform float uSliceZ;

  ${QUANTUM_UNIFORMS}
  ${PREV_QUANTUM_UNIFORMS}

  varying float vValue;
  varying float vAlpha;
  varying float vSparkle;
  varying float vPointSize;

  ${QUANTUM_MATH}

  void hideParticle() {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    vValue = 0.0;
    vAlpha = 0.0;
    vSparkle = 0.0;
    vPointSize = 0.0;
  }

  void main() {
    float mixT = clamp(uMix, 0.0, 1.0);
    vec3 pos = (uUseSim > 0.5 && uIsPrev < 0.5 && mixT >= 0.999) ? texture2D(uSimTex, aUv).xyz : position;

    if (pos.x > uSliceX || pos.y > uSliceY || pos.z > uSliceZ) {
      hideParticle();
      return;
    }

    float val = 0.0;
    float sourceWeight = 1.0;

    if (mixT >= 0.999) {
      if (uIsPrev > 0.5) {
        hideParticle();
        return;
      }
      val = getWavefunction(pos, uL, uM, uScale, uAngNorm, uRadialMap, uMaxRad);
    } else if (mixT <= 0.001) {
      if (uIsPrev < 0.5) {
        hideParticle();
        return;
      }
      val = getWavefunction(pos, uPrevL, uPrevM, uPrevScale, uPrevAngNorm, uPrevRadialMap, uPrevMaxRad);
    } else {
      float valPrev = getWavefunction(pos, uPrevL, uPrevM, uPrevScale, uPrevAngNorm, uPrevRadialMap, uPrevMaxRad);
      float valTarget = getWavefunction(pos, uL, uM, uScale, uAngNorm, uRadialMap, uMaxRad);
      val = mix(valPrev, valTarget, mixT);

      float wPrev = (1.0 - mixT) * valPrev * valPrev;
      float wCurr = mixT * valTarget * valTarget;
      float denom = wPrev + wCurr;
      sourceWeight = denom > 1e-10 ? mix(wCurr, wPrev, uIsPrev) / denom : 0.0;
    }

    float absVal = abs(val);
    float finalWeight = smoothstep(0.006, 0.09, absVal) * sourceWeight;

    if (finalWeight < 0.002) {
      hideParticle();
      return;
    }

    float r = length(pos);
    float phaseOffset = aSeed * 6.2831853 + r * 4.2;
    float pulse = 0.5 + 0.5 * sin(uTime * (1.4 + aSeed * 2.2) + phaseOffset);
    float shimmerAmount = uShimmer;

    pos *= 1.0 + shimmerAmount * 0.006 * sin(uTime * 1.8 + phaseOffset);

    vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPosition;

    float dist = max(0.35, -mvPosition.z);
    float sizePresence = smoothstep(0.006, 0.22, absVal);
    float densityBoost = clamp(absVal * 1.4, 0.0, 1.0);
    float twinkleScale = mix(1.0, 0.72 + 0.6 * pulse, shimmerAmount);
    float sizeFactor = (0.72 + 0.68 * aSeed + 0.45 * densityBoost) * twinkleScale * sizePresence;

    float rawSize = uPointSize * sizeFactor * uPixelRatio * (3.2 / dist);
    float minRasterSize = 2.6 * uPixelRatio;
    float finalSize = clamp(max(rawSize, minRasterSize), minRasterSize, 32.0);
    float subpixelCoverage = clamp(rawSize / finalSize, 0.0, 1.0);
    float energyScale = subpixelCoverage * subpixelCoverage;

    gl_PointSize = finalSize;

    float depthFade = 1.0 - smoothstep(1.8, 18.0, dist);
    float coreAlpha = 0.34 + 0.48 * densityBoost;
    float twinkleAlpha = mix(1.0, 0.58 + 0.68 * pulse, shimmerAmount);

    vValue = val;
    vAlpha = coreAlpha * twinkleAlpha * (0.45 + 0.55 * depthFade) * finalWeight * energyScale;
    vSparkle = smoothstep(0.75, 1.0, pulse) * shimmerAmount * (0.5 + 0.5 * densityBoost);
    vPointSize = finalSize / max(uPixelRatio, 1.0);
  }
`;

export const PARTICLE_FRAGMENT_SHADER = `
  precision highp float;

  uniform sampler2D uGradientMap;
  uniform float uUseAbsoluteVal;
  uniform float uOpacity;
  uniform float uGlow;
  uniform float uAlphaScale;

  varying float vValue;
  varying float vAlpha;
  varying float vSparkle;
  varying float vPointSize;

  ${COMMON_COLOR_FN}

  void main() {
    vec2 uv = gl_PointCoord - vec2(0.5);
    float distSq = dot(uv, uv);
    if (distSq > 0.25) discard;

    float dist = sqrt(distSq);
    float sharpness = smoothstep(2.2, 5.5, vPointSize);
    float core = (1.0 - smoothstep(0.0, 0.16, dist)) * sharpness;
    float disc = 1.0 - smoothstep(0.08, 0.48, dist);
    float halo = exp(-distSq * mix(10.0, 18.0, sharpness));
    float edgeFade = 1.0 - smoothstep(0.32, 0.5, dist);

    vec3 baseCol = getOrbitalColor(vValue);
    float boost = 0.65 + uGlow * 0.32;
    vec3 col = baseCol * (disc * 0.72 * sharpness + halo * mix(0.95, 0.48, sharpness)) * boost;
    col += mix(baseCol, vec3(1.0), 0.65) * (core * (0.4 + 0.55 * vSparkle) * boost);

    float alpha = (disc * 0.4 * sharpness + halo * mix(0.75, 0.38, sharpness)) * edgeFade * vAlpha * uOpacity * uAlphaScale;
    alpha = clamp(alpha, 0.0, 0.85);

    if (alpha < 0.001) discard;
    gl_FragColor = vec4(col, alpha);
  }
`;

export const SLICE_VERTEX_SHADER = `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

export const SLICE_FRAGMENT_SHADER = `
  precision highp float;

  uniform sampler2D uGradientMap;
  uniform float uUseAbsoluteVal;
  uniform float uOpacity;
  uniform float uContourFreq;
  uniform float uGlow;
  uniform float uTime;

  uniform float uSliceX;
  uniform float uSliceY;
  uniform float uSliceZ;
  uniform vec3 uPlaneAxis;
  uniform float uPlaneOffset;

  ${QUANTUM_UNIFORMS}
  ${PREV_QUANTUM_UNIFORMS}

  uniform float uMix;

  varying vec2 vUv;

  ${QUANTUM_MATH}
  ${COMMON_COLOR_FN}

  ${INTERPOLATED_WAVEFUNCTION_FN}

  void main() {
    vec2 c = vUv * 2.0 - 1.0;
    vec3 p = vec3(0.0);

    if (uPlaneAxis.x > 0.5) {
      p = vec3(uPlaneOffset, c.y, -c.x);
    } else if (uPlaneAxis.y > 0.5) {
      p = vec3(c.x, uPlaneOffset, -c.y);
    } else {
      p = vec3(c.x, c.y, uPlaneOffset);
    }

    float eps = 0.004;
    if (p.x > uSliceX + eps || p.y > uSliceY + eps || p.z > uSliceZ + eps) {
      discard;
    }

    float border = max(smoothstep(0.975, 0.998, abs(c.x)), smoothstep(0.975, 0.998, abs(c.y)));

    float grid = max(
      1.0 - smoothstep(0.0, 0.012, abs(fract((c.x + 1.0) * 4.0 + 0.5) - 0.5)),
      1.0 - smoothstep(0.0, 0.012, abs(fract((c.y + 1.0) * 4.0 + 0.5) - 0.5))
    ) * 0.08;

    float axisLine = max(
      1.0 - smoothstep(0.0, 0.009, abs(c.x)),
      1.0 - smoothstep(0.0, 0.009, abs(c.y))
    ) * 0.16;

    float val = getInterpolatedWavefunction(p);
    float density = val * val;
    float logField = log(1.0 + density * 85.0) * 0.2244985;
    float ampField = sqrt(clamp(logField, 0.0, 1.0));

    float contourWave = sin(density * uContourFreq * 1.4 * 3.14159265);
    float contour = smoothstep(0.92, 0.99, abs(contourWave)) * smoothstep(0.0005, 0.015, density);

    float nodalMask = (1.0 - smoothstep(0.002, 0.02, abs(val))) * (1.0 - smoothstep(0.15, 1.0, length(c)));
    float ringWave = smoothstep(0.93, 0.995, abs(sin(ampField * (uContourFreq * 0.45) * 3.14159265 + uTime * 0.25))) * smoothstep(0.05, 0.25, ampField);

    vec3 orbitalCol = getOrbitalColor(val);
    vec3 fillCol = orbitalCol * (ampField * 0.85 * (0.7 + 0.35 * uGlow));
    vec3 lineCol = mix(orbitalCol, vec3(1.0), 0.45) * max(contour * 0.65, ringWave * 0.85);
    vec3 frameCol = vec3(0.38, 0.65, 0.98) * (border * 0.55 + grid + axisLine);
    vec3 nodalCol = vec3(0.65, 0.78, 0.96) * nodalMask * 0.06;

    vec3 col = fillCol + lineCol + frameCol + nodalCol;
    float alpha = clamp(ampField * 0.68 + ringWave * 0.5 + contour * 0.4 + border * 0.35 + axisLine * 0.5 + grid * 0.5, 0.0, 0.95) * uOpacity;

    if (alpha < 0.01) discard;
    gl_FragColor = vec4(col, alpha);
  }
`;
