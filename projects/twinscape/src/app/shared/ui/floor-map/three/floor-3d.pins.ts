import * as THREE from 'three';
import { FloorIcon } from '../floor-map.icons';
import { Floor3dPin } from './floor-3d.model';
import type { Floor3dPalette } from './floor-3d.build';

/** Pixels the chip is drawn at (before device pixel ratio); the sprite shows it at about this size. */
export const PIN_PX = 30;

/** Each look is drawn once and shared by every pin that wears it. */
const cache = new Map<string, THREE.CanvasTexture>();

/** Every pin look drawn so far, for freeing when the last 3D view closes. */
export function clearPinTextures(): void {
  for (const texture of cache.values()) texture.dispose();
  cache.clear();
}

function drawIcon(context: CanvasRenderingContext2D, icon: FloorIcon, size: number, color: string): void {
  const [, , boxW, boxH] = icon.box.split(/\s+/).map(Number);
  const scale = size / Math.max(boxW, boxH);
  context.save();
  context.translate(-size / 2, -size / 2);
  context.scale(scale, scale);
  for (const shape of icon.shapes) {
    const path = new Path2D(shape.d);
    const paint = shape.color ?? color;
    if (shape.filled || icon.strokeWidth === 0) {
      context.fillStyle = paint;
      context.fill(path);
    } else {
      context.strokeStyle = paint;
      context.lineWidth = icon.strokeWidth;
      context.lineCap = 'round';
      context.lineJoin = 'round';
      context.stroke(path);
    }
  }
  context.restore();
}

/**
 * A pin's chip, as in 2D: a white disc ringed in the type's colour, or in the status palette a calm
 * chip that only changes for exceptions (amber idle with a pause mark, dashed "?" for an uncertain
 * position, hollow when not seen, red with "!" for an alert). Drawn on a canvas at device
 * resolution, with a soft shadow, so it stays crisp at any zoom.
 */
export function pinTexture(pin: Floor3dPin, palette: Floor3dPalette): THREE.CanvasTexture {
  const status = pin.palette === 'status';
  const key = `${pin.palette}|${pin.state}|${pin.color}|${pin.alarm}|${pin.ghost}|${pin.icon.shapes.map((shape) => shape.d.length).join(',')}|${palette.ink}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const ratio = Math.min(2, globalThis.devicePixelRatio || 1) * 2;
  const size = PIN_PX * ratio;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size * 2;
  const context = canvas.getContext('2d');
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  cache.set(key, texture);
  if (!context) return texture;

  const centre = size;
  const radius = size * 0.42;
  const alarm = pin.alarm || pin.state === 'alarm';
  const ring = alarm ? palette.danger : status ? (pin.state === 'idle' ? palette.warning : pin.state === 'offline' ? '#94a3b8' : palette.ink) : pin.color;
  const fill = alarm ? palette.danger : status && pin.state === 'idle' ? palette.warning : '#ffffff';
  const glyph = alarm ? '#ffffff' : status ? (pin.state === 'offline' ? '#94a3b8' : palette.ink) : pin.color;

  context.translate(centre, centre);
  context.globalAlpha = pin.ghost ? 0.6 : 1;
  // Soft drop shadow, so the chip floats over the floor.
  context.shadowColor = 'rgba(15, 23, 42, 0.32)';
  context.shadowBlur = size * 0.16;
  context.shadowOffsetY = size * 0.06;
  context.beginPath();
  context.arc(0, 0, radius, 0, Math.PI * 2);
  context.fillStyle = status && pin.state === 'offline' ? 'rgba(255,255,255,0.75)' : fill;
  context.fill();
  context.shadowColor = 'transparent';
  context.lineWidth = size * (alarm ? 0.07 : 0.06);
  context.strokeStyle = ring;
  if (status && pin.state === 'stale') context.setLineDash([size * 0.1, size * 0.07]);
  context.stroke();
  context.setLineDash([]);
  if (alarm) {
    // The steady outer ring of an alert.
    context.beginPath();
    context.arc(0, 0, radius + size * 0.1, 0, Math.PI * 2);
    context.lineWidth = size * 0.035;
    context.strokeStyle = palette.danger;
    context.globalAlpha = 0.45;
    context.stroke();
    context.globalAlpha = 1;
  }
  drawIcon(context, pin.icon, radius * 1.05, glyph);

  const badge = alarm ? '!' : status && pin.state === 'idle' ? 'II' : status && pin.state === 'stale' ? '?' : '';
  if (badge) {
    const at = radius * 0.78;
    context.beginPath();
    context.arc(at, -at, size * 0.15, 0, Math.PI * 2);
    context.fillStyle = '#ffffff';
    context.fill();
    context.lineWidth = size * 0.03;
    context.strokeStyle = alarm ? palette.danger : ring;
    context.stroke();
    context.fillStyle = alarm ? palette.danger : palette.ink;
    context.font = `800 ${Math.round(size * 0.18)}px Inter, system-ui, sans-serif`;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(badge, at, -at + size * 0.01);
  }
  texture.needsUpdate = true;
  return texture;
}

/** A soft radial glow, white at the centre, for floor discs and beams. */
export function glowTexture(): THREE.CanvasTexture {
  const key = 'glow';
  const hit = cache.get(key);
  if (hit) return hit;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d');
  if (context) {
    const gradient = context.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    gradient.addColorStop(0, 'rgba(255,255,255,1)');
    gradient.addColorStop(0.45, 'rgba(255,255,255,0.45)');
    gradient.addColorStop(1, 'rgba(255,255,255,0)');
    context.fillStyle = gradient;
    context.fillRect(0, 0, size, size);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  cache.set(key, texture);
  return texture;
}

/** A vertical fade for alert beams: solid at the floor, gone at the top. */
export function beamTexture(): THREE.CanvasTexture {
  const key = 'beam';
  const hit = cache.get(key);
  if (hit) return hit;
  const canvas = document.createElement('canvas');
  canvas.width = 4;
  canvas.height = 128;
  const context = canvas.getContext('2d');
  if (context) {
    const gradient = context.createLinearGradient(0, 0, 0, 128);
    gradient.addColorStop(0, 'rgba(255,255,255,0)');
    gradient.addColorStop(1, 'rgba(255,255,255,0.85)');
    context.fillStyle = gradient;
    context.fillRect(0, 0, 4, 128);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  cache.set(key, texture);
  return texture;
}

/**
 * A count beacon for pins that would overlap on screen, like the 2D map's clusters: the number on a
 * chip in the worst member's colour (red when any is alerting), with a soft halo ring.
 */
export function countTexture(count: number, tone: string, alarm: boolean): THREE.CanvasTexture {
  const key = `count|${count}|${tone}|${alarm}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const ratio = Math.min(2, globalThis.devicePixelRatio || 1) * 2;
  const size = PIN_PX * ratio;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size * 2;
  const context = canvas.getContext('2d');
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  cache.set(key, texture);
  if (!context) return texture;
  context.translate(size, size);
  const radius = size * 0.5;
  context.beginPath();
  context.arc(0, 0, radius + size * 0.12, 0, Math.PI * 2);
  context.fillStyle = tone;
  context.globalAlpha = 0.18;
  context.fill();
  context.globalAlpha = 1;
  context.shadowColor = 'rgba(15, 23, 42, 0.3)';
  context.shadowBlur = size * 0.16;
  context.shadowOffsetY = size * 0.06;
  context.beginPath();
  context.arc(0, 0, radius, 0, Math.PI * 2);
  context.fillStyle = alarm ? tone : '#ffffff';
  context.fill();
  context.shadowColor = 'transparent';
  context.lineWidth = size * 0.07;
  context.strokeStyle = tone;
  context.stroke();
  context.fillStyle = alarm ? '#ffffff' : tone;
  context.font = `750 ${Math.round(size * (count > 99 ? 0.36 : 0.46))}px Inter, system-ui, sans-serif`;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText(String(count), 0, size * 0.03);
  texture.needsUpdate = true;
  return texture;
}

/** A faint square grid for the slab, like drafting paper under the model. */
export function gridTexture(ink: string): THREE.CanvasTexture {
  const key = `grid|${ink}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d');
  if (context) {
    context.strokeStyle = ink;
    context.globalAlpha = 0.1;
    context.lineWidth = 2;
    context.strokeRect(0, 0, size, size);
    context.globalAlpha = 0.05;
    context.lineWidth = 1;
    for (const at of [size / 4, size / 2, (size * 3) / 4]) {
      context.beginPath();
      context.moveTo(at, 0);
      context.lineTo(at, size);
      context.moveTo(0, at);
      context.lineTo(size, at);
      context.stroke();
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  cache.set(key, texture);
  return texture;
}
