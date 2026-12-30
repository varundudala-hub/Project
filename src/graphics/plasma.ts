import * as THREE from 'three';

/** Animated, noise-driven plasma for thruster exhaust cones (cone axis along local -Z). */
export function createPlasmaMaterial(color: number, length: number, core: boolean): THREE.ShaderMaterial {
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color(color) },
      uLength: { value: length },
      uPower: { value: core ? 5.0 : 3.2 },
      uWhite: { value: core ? 0.75 : 0.2 },
    },
    vertexShader: `
      uniform float uTime;
      uniform float uLength;
      varying float vAlong;
      varying vec3 vLocal;
      varying vec3 vViewNormal;
      varying vec3 vViewDir;
      void main() {
        vAlong = clamp(-position.z / uLength, 0.0, 1.0);
        vec3 p = position;
        float wobble = sin(vAlong * 17.0 - uTime * 34.0) * 0.16 + sin(vAlong * 31.0 - uTime * 57.0) * 0.09;
        p.xy *= 1.0 + wobble * vAlong;
        vLocal = p;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vViewNormal = normalize(normalMatrix * normal);
        vViewDir = -mv.xyz;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uColor;
      uniform float uPower;
      uniform float uWhite;
      varying float vAlong;
      varying vec3 vLocal;
      varying vec3 vViewNormal;
      varying vec3 vViewDir;
      void main() {
        float facing = abs(dot(normalize(vViewNormal), normalize(vViewDir)));
        float streak = sin(vLocal.x * 38.0 + uTime * 21.0) * sin(vLocal.y * 41.0 - uTime * 17.0)
          + sin(vAlong * 26.0 - uTime * 46.0);
        float flicker = 0.72 + 0.28 * streak;
        float fade = pow(1.0 - vAlong, 1.5) * pow(facing, 0.8);
        vec3 col = mix(uColor, vec3(1.0), uWhite + (1.0 - vAlong) * 0.3);
        gl_FragColor = vec4(col * uPower * flicker, clamp(fade * flicker, 0.0, 1.0));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  return material;
}

/** Drives the plasma clock from the render loop without any per-car bookkeeping. */
export function animatePlasma(mesh: THREE.Mesh): void {
  mesh.onBeforeRender = () => {
    const material = mesh.material as THREE.ShaderMaterial;
    material.uniforms.uTime.value = performance.now() / 1000;
    material.uniformsNeedUpdate = true;
  };
}
