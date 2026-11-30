/**
 * View-only effect state: particles and camera shake. Not part of the
 * simulation; visual randomness here may use Math.random.
 */
import { getLaneX, getRowY } from './constants';

export interface ParticleData {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  color: [number, number, number];
  size: number;
}

const MAX_PARTICLES_STORED = 800;

export const particles: ParticleData[] = [];

function pushParticle(p: Omit<ParticleData, 'maxLife'>) {
  if (particles.length >= MAX_PARTICLES_STORED) particles.shift();
  particles.push({ ...p, maxLife: p.life });
}

export const cameraShake = { intensity: 0 };

export function triggerCameraShake(intensity: number) {
  cameraShake.intensity = Math.max(cameraShake.intensity, intensity);
}

export function updateCameraShake(delta: number) {
  cameraShake.intensity *= Math.max(0, 1 - delta * 6);
  if (cameraShake.intensity < 0.01) cameraShake.intensity = 0;
}

export function resetFx() {
  particles.length = 0;
  cameraShake.intensity = 0;
}

export function spawnBlockParticles(
  lane: number,
  row: number,
  color: readonly [number, number, number],
  count = 12,
  speed = 3.5,
) {
  const x = getLaneX(lane);
  const y = getRowY(row);
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2 + Math.random() * 0.5;
    const spd = speed * 0.6 + Math.random() * speed;
    pushParticle({
      x: x + (Math.random() - 0.5) * 0.3,
      y: y + (Math.random() - 0.5) * 0.2,
      z: (Math.random() - 0.5) * 0.3,
      vx: Math.cos(angle) * spd,
      vy: Math.sin(angle) * spd * 0.8 + 1.5,
      vz: (Math.random() - 0.5) * spd * 0.5,
      life: 0.3 + Math.random() * 0.35,
      color: [
        Math.min(1, Math.max(0, color[0] + (Math.random() - 0.5) * 0.15)),
        Math.min(1, Math.max(0, color[1] + (Math.random() - 0.5) * 0.15)),
        Math.min(1, Math.max(0, color[2] + (Math.random() - 0.5) * 0.15)),
      ],
      size: 0.05 + Math.random() * 0.08,
    });
  }
}

export function spawnGemSparkles(lane: number, row: number) {
  const x = getLaneX(lane);
  const y = getRowY(row);
  for (let i = 0; i < 16; i++) {
    const angle = (i / 16) * Math.PI * 2;
    const spd = 2 + Math.random() * 4;
    pushParticle({
      x: x + (Math.random() - 0.5) * 0.2,
      y: y + (Math.random() - 0.5) * 0.2,
      z: (Math.random() - 0.5) * 0.4,
      vx: Math.cos(angle) * spd,
      vy: Math.sin(angle) * spd + 2,
      vz: (Math.random() - 0.5) * spd * 0.6,
      life: 0.4 + Math.random() * 0.3,
      color: [1.0, 0.85 + Math.random() * 0.15, 0.1 + Math.random() * 0.3],
      size: 0.03 + Math.random() * 0.05,
    });
  }
}

export function spawnDashTrail(x: number, y: number) {
  for (let i = 0; i < 3; i++) {
    pushParticle({
      x: x + (Math.random() - 0.5) * 0.4,
      y: y + 0.3 + Math.random() * 0.5,
      z: (Math.random() - 0.5) * 0.3,
      vx: (Math.random() - 0.5) * 1.5,
      vy: 2 + Math.random() * 2,
      vz: (Math.random() - 0.5) * 0.8,
      life: 0.15 + Math.random() * 0.12,
      color: [0.3 + Math.random() * 0.2, 0.7 + Math.random() * 0.3, 1.0],
      size: 0.04 + Math.random() * 0.04,
    });
  }
}

export function spawnDeathParticles(x: number, y: number) {
  for (let i = 0; i < 30; i++) {
    const angle = (i / 30) * Math.PI * 2;
    const spd = 3 + Math.random() * 5;
    pushParticle({
      x,
      y,
      z: 0,
      vx: Math.cos(angle) * spd,
      vy: Math.sin(angle) * spd,
      vz: (Math.random() - 0.5) * 4,
      life: 0.5 + Math.random() * 0.5,
      color: [0.8 + Math.random() * 0.2, 0.1 + Math.random() * 0.2, 0.0],
      size: 0.06 + Math.random() * 0.1,
    });
  }
}

/** Big fiery burst for a TNT blast (warm colours, wide spread). */
export function spawnExplosion(lane: number, row: number) {
  const x = getLaneX(lane);
  const y = getRowY(row);
  for (let i = 0; i < 56; i++) {
    const angle = (i / 56) * Math.PI * 2 + Math.random() * 0.3;
    const spd = 3 + Math.random() * 8;
    const hot = Math.random();
    pushParticle({
      x: x + (Math.random() - 0.5) * 0.6,
      y: y + (Math.random() - 0.5) * 0.6,
      z: (Math.random() - 0.5) * 0.6,
      vx: Math.cos(angle) * spd,
      vy: Math.sin(angle) * spd * 0.9 + 1,
      vz: (Math.random() - 0.5) * spd * 0.8,
      life: 0.4 + Math.random() * 0.5,
      color: [1.0, 0.25 + hot * 0.65, hot > 0.8 ? 0.5 : 0.05],
      size: 0.07 + Math.random() * 0.14,
    });
  }
}

/** Icy-blue shards for smashed cracked rock. */
export function spawnCrackedSmash(lane: number, row: number) {
  const x = getLaneX(lane);
  const y = getRowY(row);
  for (let i = 0; i < 26; i++) {
    const angle = (i / 26) * Math.PI * 2 + Math.random() * 0.4;
    const spd = 3 + Math.random() * 5;
    const bright = 0.6 + Math.random() * 0.4;
    pushParticle({
      x: x + (Math.random() - 0.5) * 0.5,
      y: y + (Math.random() - 0.5) * 0.5,
      z: (Math.random() - 0.5) * 0.4,
      vx: Math.cos(angle) * spd,
      vy: Math.sin(angle) * spd + 1.5,
      vz: (Math.random() - 0.5) * spd * 0.6,
      life: 0.35 + Math.random() * 0.4,
      color: [0.55 * bright, 0.8 * bright, 1.0 * bright],
      size: 0.05 + Math.random() * 0.1,
    });
  }
}

/** Orange embers when lava is touched or dashed through. */
export function spawnLavaSplash(lane: number, row: number) {
  const x = getLaneX(lane);
  const y = getRowY(row);
  for (let i = 0; i < 18; i++) {
    const angle = Math.random() * Math.PI * 2;
    const spd = 2 + Math.random() * 4;
    pushParticle({
      x: x + (Math.random() - 0.5) * 0.5,
      y: y + (Math.random() - 0.5) * 0.4,
      z: (Math.random() - 0.5) * 0.4,
      vx: Math.cos(angle) * spd,
      vy: Math.abs(Math.sin(angle)) * spd + 2,
      vz: (Math.random() - 0.5) * 2,
      life: 0.4 + Math.random() * 0.4,
      color: [1.0, 0.35 + Math.random() * 0.3, 0.05],
      size: 0.05 + Math.random() * 0.07,
    });
  }
}

/** Small white-cyan spark for a near miss, at the player's side. */
export function spawnNearMissSpark(x: number, y: number) {
  for (let i = 0; i < 8; i++) {
    const angle = Math.random() * Math.PI * 2;
    const spd = 1.5 + Math.random() * 3;
    pushParticle({
      x: x + (Math.random() - 0.5) * 0.3,
      y: y + (Math.random() - 0.5) * 0.3,
      z: 0.3,
      vx: Math.cos(angle) * spd,
      vy: Math.sin(angle) * spd + 1,
      vz: Math.random() * 1.5,
      life: 0.2 + Math.random() * 0.2,
      color: [0.9, 1.0, 1.0],
      size: 0.03 + Math.random() * 0.04,
    });
  }
}
