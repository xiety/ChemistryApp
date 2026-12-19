export const QUANTUM_MATH = `
  const float PI = 3.14159265359;

  float legendre(int l, int m, float x) {
    float result = 0.0;
    int absM = abs(m);

    if (absM <= l) {
      float pmm = 1.0;

      if (absM > 0) {
        float somx2 = sqrt(max(0.0, (1.0 - x) * (1.0 + x)));
        float fact = 1.0;
        for (int i = 1; i <= 8; i++) {
          if (i <= absM) {
            pmm *= -fact * somx2;
            fact += 2.0;
          }
        }
      }

      if (l == absM) {
        result = pmm;
      } else {
        float pmm1 = x * (2.0 * float(absM) + 1.0) * pmm;
        if (l == absM + 1) {
          result = pmm1;
        } else {
          float p_prev = pmm1;
          float p_prev2 = pmm;
          float pl = 0.0;

          for (int ll = 0; ll <= 8; ll++) {
            int currentL = absM + 2 + ll;
            if (currentL <= l) {
              float fL = float(currentL);
              float term1 = x * (2.0 * fL - 1.0) * p_prev;
              float term2 = (fL + float(absM) - 1.0) * p_prev2;
              pl = (term1 - term2) / (fL - float(absM));

              p_prev2 = p_prev;
              p_prev = pl;
            }
          }
          result = pl;
        }
      }
    }
    return result;
  }

  float getWavefunction(vec3 p, int l, int m, float boxScale, float angNorm, sampler2D radTex, float maxRad) {
    float val = 0.0;

    vec3 pos = p * boxScale;
    float r = length(pos);

    float u = r / maxRad;

    if (u <= 1.0) {
        float safeR = r + 1e-20;

        float R = texture2D(radTex, vec2(u, 0.5)).r;

        float cosTheta = clamp(pos.z / safeR, -1.0, 1.0);
        float phi = atan(pos.y, pos.x);

        float Y_val = legendre(l, m, cosTheta);
        float Y = 0.0;

        if (m == 0) {
            Y = angNorm * Y_val;
        } else {
            float sqrt2 = 1.41421356;
            if (m > 0) {
                Y = sqrt2 * angNorm * Y_val * cos(float(m) * phi);
            } else {
                Y = sqrt2 * angNorm * Y_val * sin(float(-m) * phi);
            }
        }

        val = R * Y;
    }

    return val;
  }
`;

export const COMMON_COLOR_FN = `
  vec3 getOrbitalColor(float val) {
    float signedT = clamp(val * 0.5 + 0.5, 0.01, 0.99);
    float absT = clamp(abs(val) * 1.2, 0.0, 1.0);
    float t = mix(signedT, absT, step(0.5, uUseAbsoluteVal));
    return texture2D(uGradientMap, vec2(t, 0.5)).rgb;
  }
`;

export const INTERPOLATED_WAVEFUNCTION_FN = `
  float getInterpolatedWavefunction(vec3 p) {
    float finalVal = 0.0;
    if (uMix < 0.001) {
      finalVal = getWavefunction(p, uPrevL, uPrevM, uPrevScale, uPrevAngNorm, uPrevRadialMap, uPrevMaxRad);
    } else if (uMix > 0.999) {
      finalVal = getWavefunction(p, uL, uM, uScale, uAngNorm, uRadialMap, uMaxRad);
    } else {
      float valPrev = getWavefunction(p, uPrevL, uPrevM, uPrevScale, uPrevAngNorm, uPrevRadialMap, uPrevMaxRad);
      float valTarget = getWavefunction(p, uL, uM, uScale, uAngNorm, uRadialMap, uMaxRad);
      finalVal = mix(valPrev, valTarget, uMix);
    }
    return finalVal;
  }
`;

export const LIGHTING_MATH = `
  vec3 getLighting(vec3 col, vec3 normal, vec3 viewDir, vec3 lightDir) {
      float diff = max(dot(normal, lightDir), 0.0);
      vec3 halfDir = normalize(lightDir + viewDir);
      float spec = pow(max(dot(normal, halfDir), 0.0), 32.0);
      return col * (0.3 + 0.7 * diff) + vec3(0.3) * spec;
  }
`;

export const VERTEX_SHADER = `
  varying vec3 vOrigin;
  void main() {
    vOrigin = vec3(modelMatrix * vec4(position, 1.0));
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

export const FRAGMENT_SHADER = `
  precision highp float;

  uniform vec3 uCameraPos;
  uniform float uGlow;

  uniform sampler2D uGradientMap;
  uniform float uUseAbsoluteVal;

  uniform float uIsoLines;
  uniform float uShowCloud;
  uniform float uShowSurface;

  uniform float uContourFreq;
  uniform float uSliceX;
  uniform float uSliceY;
  uniform float uSliceZ;
  uniform float uDithering;
  uniform float uThreshold;
  uniform float uOpacity;
  uniform float uRaySteps;

  uniform int uL;
  uniform int uM;
  uniform float uScale;
  uniform float uAngNorm;
  uniform float uMaxRad;
  uniform sampler2D uRadialMap;

  uniform int uPrevL;
  uniform int uPrevM;
  uniform float uPrevScale;
  uniform float uPrevAngNorm;
  uniform float uPrevMaxRad;
  uniform sampler2D uPrevRadialMap;

  uniform float uMix;

  varying vec3 vOrigin;

  ${QUANTUM_MATH}
  ${COMMON_COLOR_FN}
  ${LIGHTING_MATH}

  float random(vec2 p) {
    return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
  }

  ${INTERPOLATED_WAVEFUNCTION_FN}

  vec3 getNormal(vec3 p) {
    float eps = 0.005;
    float val = getInterpolatedWavefunction(p);
    float x1 = getInterpolatedWavefunction(p + vec3(eps, 0.0, 0.0));
    float y1 = getInterpolatedWavefunction(p + vec3(0.0, eps, 0.0));
    float z1 = getInterpolatedWavefunction(p + vec3(0.0, 0.0, eps));

    float dx = abs(x1) - abs(val);
    float dy = abs(y1) - abs(val);
    float dz = abs(z1) - abs(val);

    vec3 grad = vec3(dx, dy, dz);
    vec3 result = vec3(0.0, 0.0, 1.0);

    if (dot(grad, grad) >= 1e-12) {
      result = normalize(-grad);
    }

    return result;
  }

  void main() {
    vec3 rayDir = normalize(vOrigin - uCameraPos);

    if (abs(rayDir.x) < 1e-6) rayDir.x = 1e-6;
    if (abs(rayDir.y) < 1e-6) rayDir.y = 1e-6;
    if (abs(rayDir.z) < 1e-6) rayDir.z = 1e-6;

    vec3 viewDir = -rayDir;
    vec3 lightDir = normalize(vec3(5.0, 10.0, 7.0));

    vec3 boxMin = vec3(-1.0);
    vec3 boxMax = vec3(uSliceX, uSliceY, uSliceZ);

    vec3 invDir = 1.0 / rayDir;
    vec3 tMinVec = (boxMin - uCameraPos) * invDir;
    vec3 tMaxVec = (boxMax - uCameraPos) * invDir;

    vec3 t1 = min(tMinVec, tMaxVec);
    vec3 t2 = max(tMinVec, tMaxVec);

    float tNear = max(max(t1.x, t1.y), t1.z);
    float tFar = min(min(t2.x, t2.y), t2.z);

    if (tNear > tFar) discard;

    float tStart = max(tNear, 0.0);

    vec3 normalExit = vec3(0.0);
    if (t2.x <= t2.y && t2.x <= t2.z) normalExit = vec3(-sign(rayDir.x), 0.0, 0.0);
    else if (t2.y <= t2.z) normalExit = vec3(0.0, -sign(rayDir.y), 0.0);
    else normalExit = vec3(0.0, 0.0, -sign(rayDir.z));

    vec3 normalEntry = vec3(0.0);
    if (t1.x >= t1.y && t1.x >= t1.z) normalEntry = vec3(-sign(rayDir.x), 0.0, 0.0);
    else if (t1.y >= t1.z) normalEntry = vec3(0.0, -sign(rayDir.y), 0.0);
    else normalEntry = vec3(0.0, 0.0, -sign(rayDir.z));

    float nominalStepSize = 3.5 / uRaySteps;
    if (uDithering > 0.01) {
       tStart += random(gl_FragCoord.xy) * nominalStepSize * uDithering;
    }

    vec3 p = uCameraPos + tStart * rayDir;
    float dist = tStart;

    vec4 colorAcc = vec4(0.0);

    bool renderIso = uIsoLines > 0.5;
    bool renderCloud = uShowCloud > 0.5;
    bool renderSurface = uShowSurface > 0.5;

    float prevVal = getInterpolatedWavefunction(p);
    float prevAbsVal = abs(prevVal);
    bool wasInside = prevAbsVal > uThreshold;

    if (renderSurface && wasInside && tNear > 0.0) {
        vec3 col = getOrbitalColor(prevVal);
        vec3 lighting = getLighting(col, normalEntry, viewDir, lightDir);
        float alpha = uOpacity;
        colorAcc.rgb += (1.0 - colorAcc.a) * alpha * lighting;
        colorAcc.a += (1.0 - colorAcc.a) * alpha;
    }

    int maxSteps = int(uRaySteps);

    for(int i = 0; i < 256; i++) {
      if (i >= maxSteps) break;
      if (colorAcc.a >= 0.99) break;

      float maxStep = tFar - dist;
      if (maxStep <= 1e-5) break;

      float currentStep = min(nominalStepSize, maxStep);

      p += rayDir * currentStep;
      dist += currentStep;

      float val = getInterpolatedWavefunction(p);
      float absVal = abs(val);
      float density = val * val;
      bool isInside = absVal > uThreshold;

      if (renderSurface) {
        bool gapJump = (isInside && wasInside && (val * prevVal < 0.0));

        if (gapJump) {
            vec3 pMid = p - rayDir * (currentStep * 0.5);
            vec3 nMid = getNormal(pMid);

            float alpha = uOpacity;

            vec3 colExit = getOrbitalColor(prevVal);
            vec3 lightExit = getLighting(colExit, -nMid, viewDir, lightDir);
            colorAcc.rgb += (1.0 - colorAcc.a) * alpha * lightExit;
            colorAcc.a += (1.0 - colorAcc.a) * alpha;

            if (colorAcc.a < 0.99) {
                vec3 colEntry = getOrbitalColor(val);
                vec3 lightEntry = getLighting(colEntry, nMid, viewDir, lightDir);
                colorAcc.rgb += (1.0 - colorAcc.a) * alpha * lightEntry;
                colorAcc.a += (1.0 - colorAcc.a) * alpha;
            }

        } else if (isInside != wasInside) {
            float t = (uThreshold - prevAbsVal) / (absVal - prevAbsVal + 1e-9);
            t = clamp(t, 0.0, 1.0);

            float distHit = (dist - currentStep) + currentStep * t;
            vec3 hitPos = uCameraPos + distHit * rayDir;

            vec3 normal = getNormal(hitPos);

            if (wasInside) normal = -normal;

            vec3 col = getOrbitalColor(mix(prevVal, val, t));
            vec3 lighting = getLighting(col, normal, viewDir, lightDir);

            float alpha = uOpacity;
            colorAcc.rgb += (1.0 - colorAcc.a) * alpha * lighting;
            colorAcc.a += (1.0 - colorAcc.a) * alpha;
        }
        wasInside = isInside;
      }

      if (renderCloud && density > 0.0001) {
        float alpha = density * 50.0 * uGlow * currentStep;
        alpha = clamp(alpha, 0.0, 1.0);
        vec3 col = getOrbitalColor(val);
        colorAcc.rgb += (1.0 - colorAcc.a) * alpha * col;
        colorAcc.a += (1.0 - colorAcc.a) * alpha;
      }

      if (renderIso) {
        float contour = sin(density * uContourFreq);
        float line = smoothstep(0.95, 1.0, contour);
        if (line > 0.01) {
          vec3 col = getOrbitalColor(val);
          vec3 emission = col * line * 2.0;
          float lineAlpha = line * 0.5 * currentStep * 10.0;
          colorAcc.rgb += (1.0 - colorAcc.a) * lineAlpha * emission;
          colorAcc.a += (1.0 - colorAcc.a) * lineAlpha;
        }
      }

      prevAbsVal = absVal;
      prevVal = val;
    }

    if (renderSurface && wasInside && colorAcc.a < 0.99) {
        vec3 col = getOrbitalColor(prevVal);
        vec3 lighting = getLighting(col, normalExit, viewDir, lightDir);
        float alpha = uOpacity;
        colorAcc.rgb += (1.0 - colorAcc.a) * alpha * lighting;
        colorAcc.a += (1.0 - colorAcc.a) * alpha;
    }

    if (colorAcc.a < 0.01) discard;
    gl_FragColor = colorAcc;
  }
`;
