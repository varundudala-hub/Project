import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

const FULLSCREEN_VERTEX = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

/**
 * Camera motion blur: each pixel is reprojected with last frame's camera to find
 * its screen velocity. The area around the player's car is kept sharp.
 */
class MotionBlurPass extends ShaderPass {
  private readonly previousViewProjection = new THREE.Matrix4();
  private readonly viewProjection = new THREE.Matrix4();
  private hasHistory = false;

  constructor(private camera: THREE.PerspectiveCamera) {
    super({
      uniforms: {
        tDiffuse: { value: null },
        tDepth: { value: null },
        inverseViewProjection: { value: new THREE.Matrix4() },
        previousViewProjection: { value: new THREE.Matrix4() },
        focus: { value: new THREE.Vector3() },
        intensity: { value: 0 },
        boost: { value: 0 },
      },
      vertexShader: FULLSCREEN_VERTEX,
      fragmentShader: `
        uniform sampler2D tDiffuse;
        uniform sampler2D tDepth;
        uniform mat4 inverseViewProjection;
        uniform mat4 previousViewProjection;
        uniform vec3 focus;
        uniform float intensity;
        uniform float boost;
        varying vec2 vUv;
        void main() {
          float depth = texture2D(tDepth, vUv).x;
          vec4 world = inverseViewProjection * vec4(vec3(vUv, depth) * 2.0 - 1.0, 1.0);
          world /= world.w;
          vec4 previous = previousViewProjection * world;
          vec2 velocity = (vUv - (previous.xy / previous.w * 0.5 + 0.5)) * intensity;

          vec2 radial = vUv - 0.5;
          velocity += radial * smoothstep(0.18, 0.75, length(radial)) * boost;

          float speed = length(velocity);
          velocity *= min(1.0, 0.035 / max(speed, 0.0001));
          velocity *= smoothstep(3.5, 8.0, distance(world.xyz, focus));

          vec4 color = vec4(0.0);
          for (int i = 0; i < 9; i++) {
            color += texture2D(tDiffuse, vUv - velocity * (float(i) / 8.0 - 0.5));
          }
          gl_FragColor = color / 9.0;
        }
      `,
    });
  }

  public setMotion(focus: THREE.Vector3, intensity: number, boost: number): void {
    this.uniforms.focus.value.copy(focus);
    this.uniforms.intensity.value = intensity;
    this.uniforms.boost.value = boost;
  }

  public override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
    deltaTime: number,
    maskActive: boolean
  ): void {
    this.viewProjection.multiplyMatrices(
      this.camera.projectionMatrix,
      this.camera.matrixWorldInverse
    );
    if (!this.hasHistory) this.previousViewProjection.copy(this.viewProjection);
    this.uniforms.tDepth.value = readBuffer.depthTexture;
    this.uniforms.inverseViewProjection.value.copy(this.viewProjection).invert();
    this.uniforms.previousViewProjection.value.copy(this.previousViewProjection);
    super.render(renderer, writeBuffer, readBuffer, deltaTime, maskActive);
    this.previousViewProjection.copy(this.viewProjection);
    this.hasHistory = true;
  }
}

// Runs after tone mapping, so contrast and tints behave predictably in display space.
const GRADE_SHADER = {
  uniforms: {
    tDiffuse: { value: null },
    time: { value: 0 },
  },
  vertexShader: FULLSCREEN_VERTEX,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float time;
    varying vec2 vUv;
    void main() {
      vec2 radial = vUv - 0.5;
      vec2 fringe = radial * dot(radial, radial) * 0.008;
      vec3 color = vec3(
        texture2D(tDiffuse, vUv + fringe).r,
        texture2D(tDiffuse, vUv).g,
        texture2D(tDiffuse, vUv - fringe).b
      );
      float luminance = dot(color, vec3(0.2126, 0.7152, 0.0722));
      color = mix(vec3(luminance), color, 1.12);
      color = mix(color, color * color * (3.0 - 2.0 * color), 0.28);
      color += vec3(-0.012, 0.012, 0.035) * (1.0 - smoothstep(0.0, 0.55, luminance));
      color += vec3(0.04, 0.012, -0.025) * smoothstep(0.45, 1.0, luminance);
      color *= 1.0 - smoothstep(0.38, 0.85, length(radial)) * 0.38;
      float grain = fract(sin(dot(vUv + fract(time), vec2(12.9898, 78.233))) * 43758.5453);
      color += (grain - 0.5) * 0.022;
      gl_FragColor = vec4(color, 1.0);
    }
  `,
};

export class PostFX {
  private readonly composer: EffectComposer;
  private readonly motionBlur: MotionBlurPass;
  private readonly grade: ShaderPass;

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    // Half float keeps HDR values for bloom; the depth texture feeds motion blur.
    const target = new THREE.WebGLRenderTarget(size.x, size.y, {
      type: THREE.HalfFloatType,
      samples: 4,
      depthTexture: new THREE.DepthTexture(size.x, size.y),
    });
    this.composer = new EffectComposer(renderer, target);
    this.composer.setPixelRatio(renderer.getPixelRatio());
    this.composer.setSize(window.innerWidth, window.innerHeight);

    this.composer.addPass(new RenderPass(scene, camera));
    this.motionBlur = new MotionBlurPass(camera);
    this.composer.addPass(this.motionBlur);
    this.composer.addPass(
      new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.75, 0.6, 0.85)
    );
    this.composer.addPass(new OutputPass());
    this.grade = new ShaderPass(GRADE_SHADER);
    this.composer.addPass(this.grade);
  }

  public render(focus: THREE.Vector3, speed: number, boosting: boolean): void {
    const intensity = 0.35 + Math.min(1, speed / 45) * 0.45;
    const boost = Math.min(0.035, Math.max(0, speed - 26) * 0.0007 + (boosting ? 0.012 : 0));
    this.motionBlur.setMotion(focus, intensity, boost);
    this.grade.uniforms.time.value = performance.now() / 1000;
    this.composer.render();
  }

  public setSize(width: number, height: number, pixelRatio: number): void {
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(width, height);
  }

  public dispose(): void {
    this.composer.passes.forEach((pass) => pass.dispose());
    this.composer.dispose();
  }
}
