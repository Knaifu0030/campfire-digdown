import { useEffect, useMemo } from 'react';
import { sessionAsset } from './sessionAsset';
import { useFrame } from '../perf';
import * as THREE from 'three';
import { getLaneX, getRowY } from '../constants';
import { tutorial } from '../ui/TutorialStore';
import { useGameStore } from '../useGameStore';
import { isReducedMotion } from './motionPrefs';

/** Pulsing frame + bobbing arrow on the rock the tutorial is warning about. */
export default function TutorialMarker() {
  const ctx = useMemo(() => sessionAsset('tutorialmarker', () => {
    const outer = new THREE.Shape();
    const rect = (s: THREE.Path, h: number) => {
      s.moveTo(-h, -h); s.lineTo(h, -h); s.lineTo(h, h); s.lineTo(-h, h); s.closePath();
    };
    rect(outer, 0.78);
    const hole = new THREE.Path();
    hole.moveTo(-0.66, -0.66); hole.lineTo(-0.66, 0.66); hole.lineTo(0.66, 0.66); hole.lineTo(0.66, -0.66); hole.closePath();
    outer.holes.push(hole);
    const frameGeo = new THREE.ShapeGeometry(outer);
    const arrowGeo = new THREE.ConeGeometry(0.34, 0.7, 4);
    arrowGeo.rotateX(Math.PI); // point down
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(2.4, 0.55, 0.2), toneMapped: false, fog: false, transparent: true, depthTest: false, depthWrite: false,
      blending: THREE.AdditiveBlending, side: THREE.DoubleSide, forceSinglePass: true, // additive: one pass looks the same
    });
    const group = new THREE.Group();
    group.visible = false;
    group.renderOrder = 20;
    const frame = new THREE.Mesh(frameGeo, mat);
    const arrow = new THREE.Mesh(arrowGeo, mat);
    frame.renderOrder = arrow.renderOrder = 20;
    group.add(frame, arrow);
    return { frameGeo, arrowGeo, mat, group, frame, arrow };
  }), []);
  // ctx is a session asset (art/sessionAsset): reused by every run, never disposed

  useFrame((state) => {
    const store = useGameStore.getState();
    const tg = tutorial.target;
    const show = !!tg && store.phase === 'playing' && !store.paused;
    ctx.group.visible = show;
    if (!show || !tg) return;
    const t = state.clock.elapsedTime;
    const pulse = 0.5 + 0.5 * Math.sin(t * 7);
    ctx.group.position.set(getLaneX(tg.lane), getRowY(tg.row), 0.65);
    const s = 1 + pulse * 0.08;
    ctx.frame.scale.set(s, s, 1);
    ctx.arrow.position.set(0, 1.25 + (isReducedMotion() ? 0 : Math.sin(t * 6) * 0.14), 0);
    ctx.mat.opacity = 0.6 + pulse * 0.4;
  });

  return <primitive object={ctx.group} />;
}
