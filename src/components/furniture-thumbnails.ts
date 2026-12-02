'use client';

import { useEffect, useState } from 'react';
import * as THREE from 'three';
import { FURNITURE_KINDS, type FurnitureKind } from '@/lib/room-design';
import { flameGeometry, flameMeshes, furnitureModel, rugTexture } from './room-furnishings';

/** Pictures of each piece of furniture, rendered once from the room's own models. */
const WIDTH = 240, HEIGHT = 180;
let cache: Partial<Record<FurnitureKind, string>> | null = null;
let pending: Promise<Partial<Record<FurnitureKind, string>>> | null = null;

function render(): Partial<Record<FurnitureKind, string>> {
  const canvas = document.createElement('canvas');
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
  } catch {
    return {};
  }
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.setSize(WIDTH, HEIGHT, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight('#fff6e6', '#8a7660', 1.6));
  const key = new THREE.DirectionalLight('#fff1dc', 2.4); key.position.set(2, 4, 3); scene.add(key);
  const fill = new THREE.DirectionalLight('#dfe8ff', 0.6); fill.position.set(-3, 1.5, 1); scene.add(fill);
  const camera = new THREE.PerspectiveCamera(28, WIDTH / HEIGHT, 0.01, 100);
  const pictures: Partial<Record<FurnitureKind, string>> = {};

  for (const kind of FURNITURE_KINDS) {
    const group = new THREE.Group();
    const disposables: { dispose(): void }[] = [];
    if (kind === 'rug') {
      const texture = rugTexture({ base: '#a76f57', pattern: '#69765d', border: '#d5bb91' });
      const geometry = new THREE.PlaneGeometry(10.4, 8.2), material = new THREE.MeshStandardMaterial({ map: texture, roughness: 1 });
      const mesh = new THREE.Mesh(geometry, material); mesh.rotation.x = -Math.PI / 2;
      group.add(mesh); disposables.push(texture, geometry, material);
    } else {
      for (const { finish, geometry } of furnitureModel(kind)) {
        const material = new THREE.MeshStandardMaterial({
          vertexColors: true, roughness: finish === 'metal' ? 0.48 : finish === 'ceramic' ? 0.38 : 0.93, metalness: finish === 'metal' ? 0.48 : 0,
          side: finish === 'shade' || finish === 'leaf' ? THREE.DoubleSide : THREE.FrontSide,
          emissive: finish === 'shade' ? '#e0a052' : '#000000', emissiveIntensity: finish === 'shade' ? 0.42 : 0,
        });
        group.add(new THREE.Mesh(geometry, material)); disposables.push(geometry, material);
      }
      if (kind === 'fireplace') {
        // The fire's picture shows it lit.
        const flame = flameGeometry();
        disposables.push(flame);
        for (const { colour, position, scale, opacity } of flameMeshes(flame)) {
          const material = new THREE.MeshBasicMaterial({ color: colour, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
          const mesh = new THREE.Mesh(flame, material); mesh.position.set(...position); mesh.scale.set(...scale);
          group.add(mesh); disposables.push(material);
        }
      }
    }
    scene.add(group);
    // Fit the piece's bounds, seen from the front, a little to the right and above, as in the room.
    const sphere = new THREE.Box3().setFromObject(group).getBoundingSphere(new THREE.Sphere());
    const direction = kind === 'rug' ? new THREE.Vector3(0.25, 1.1, 1) : new THREE.Vector3(0.6, 0.42, 1);
    const distance = sphere.radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)) * 0.92;
    camera.position.copy(sphere.center).addScaledVector(direction.normalize(), distance);
    camera.lookAt(sphere.center);
    renderer.render(scene, camera);
    pictures[kind] = canvas.toDataURL('image/png');
    scene.remove(group);
    disposables.forEach(item => item.dispose());
  }
  renderer.dispose();
  renderer.forceContextLoss();
  return pictures;
}

/** The furniture pictures once they've been drawn (a moment after first use), or an empty record until then. */
export function useFurnitureThumbnails() {
  const [pictures, setPictures] = useState(cache ?? {});
  useEffect(() => {
    if (cache) return;
    let live = true;
    pending ??= new Promise(resolve => {
      // Drawn after the editor has appeared, so opening it stays quick.
      // A failed draw (no WebGL) isn't kept, so the next editor opening tries again.
      const draw = () => { const result = render(); if (Object.keys(result).length) cache = result; else pending = null; resolve(result); };
      if ('requestIdleCallback' in window) window.requestIdleCallback(draw, { timeout: 600 }); else setTimeout(draw, 60);
    });
    void pending.then(result => { if (live) setPictures(result); });
    return () => { live = false; };
  }, []);
  return pictures;
}
