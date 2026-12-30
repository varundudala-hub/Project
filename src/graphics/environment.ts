import * as THREE from 'three';

/**
 * Image based lighting: renders a small virtual studio of HDR soft boxes and
 * prefilters it, so every PBR material picks up crisp stadium reflections.
 */
export function createStadiumEnvironment(renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
  const studio = new THREE.Scene();
  const disposables: Array<{ dispose: () => void }> = [];

  const domeGeo = new THREE.SphereGeometry(60, 32, 16);
  const domeMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec3 vDir;
      void main() {
        float h = vDir.y;
        vec3 sky = mix(vec3(0.09, 0.2, 0.42), vec3(0.008, 0.012, 0.04), smoothstep(0.0, 0.7, h));
        vec3 ground = vec3(0.015, 0.05, 0.035);
        gl_FragColor = vec4(mix(ground, sky, smoothstep(-0.08, 0.04, h)), 1.0);
      }
    `,
  });
  studio.add(new THREE.Mesh(domeGeo, domeMat));
  disposables.push(domeGeo, domeMat);

  const panelGeo = new THREE.PlaneGeometry(1, 1);
  disposables.push(panelGeo);
  const addPanel = (
    color: number,
    intensity: number,
    position: [number, number, number],
    width: number,
    height: number
  ): void => {
    const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
    material.color.setHex(color).multiplyScalar(intensity);
    const panel = new THREE.Mesh(panelGeo, material);
    panel.position.set(...position);
    panel.scale.set(width, height, 1);
    panel.lookAt(0, 0, 0);
    studio.add(panel);
    disposables.push(material);
  };

  // Four floodlight banks, two overhead strips and the team glows behind each goal.
  for (const x of [-32, 32]) {
    for (const z of [-32, 32]) addPanel(0xeaf6ff, 14, [x, 26, z], 9, 5);
    addPanel(0x9fdcff, 4, [x * 0.45, 38, 0], 3, 46);
  }
  for (const side of [-1, 1]) {
    addPanel(0xffffff, 3.5, [side * 42, 11, 0], 2.2, 60);
    addPanel(0xbfe4ff, 2.2, [side * 40, 22, side * 10], 26, 1.4);
  }
  addPanel(0xffffff, 3, [0, 44, 0], 30, 8);
  addPanel(0x1b8cff, 5, [0, 4, -45], 42, 5);
  addPanel(0xff6b1a, 5, [0, 4, 45], 42, 5);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromScene(studio, 0.02);
  pmrem.dispose();
  disposables.forEach((d) => d.dispose());
  return target;
}
