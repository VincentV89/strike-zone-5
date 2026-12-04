// Walking-skeleton entry (browser-bound, exempt from the core-file bans). It draws an empty 3D
// scene and nothing else. The game-runtime unit replaces it with the real composition root.
// Not run: no browser or GPU is available in the build environment (manual script MS-SKELETON-1).
import { PerspectiveCamera, Scene, WebGLRenderer } from 'three';

const hostElement = document.getElementById('game-canvas-host');
if (!hostElement) {
  throw new Error('game-canvas-host element is missing from index.html');
}
const host: HTMLElement = hostElement;

const scene = new Scene();
const camera = new PerspectiveCamera(75, 1, 0.1, 1000);
const renderer = new WebGLRenderer({ antialias: true });
renderer.setClearColor(0x0b0f14);
host.appendChild(renderer.domElement);

function resize(): void {
  const width = host.clientWidth;
  const height = host.clientHeight;
  renderer.setSize(width, height);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  renderer.render(scene, camera);
}

window.addEventListener('resize', resize);
resize();
