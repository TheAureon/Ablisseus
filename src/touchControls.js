// On-screen controls for phones and tablets. The walking stick and looking are
// read by player.js straight from touches on the canvas; this file draws the
// stick where your thumb lands and adds the buttons: jump (rise while flying),
// sink (while flying), fly, map and settings.

import { CONFIG } from './config.js';
import { STICK_RADIUS } from './player.js';

export function createTouchControls({ canvas, player, gui }) {
  const root = document.getElementById('touch-ui');
  root.hidden = false;
  document.body.classList.add('touch');

  // ── Walking stick: appears under the left thumb, its knob follows the drag ──
  const base = root.querySelector('.stick');
  const knob = base.querySelector('.knob');
  base.style.width = base.style.height = STICK_RADIUS * 2 + 'px';
  let stickId = null;
  let sx = 0;
  let sy = 0;
  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch' || stickId !== null || e.clientX >= innerWidth / 2) return;
    stickId = e.pointerId;
    sx = e.clientX;
    sy = e.clientY;
    base.style.left = sx + 'px';
    base.style.top = sy + 'px';
    knob.style.transform = 'translate(-50%, -50%)';
    base.classList.add('show');
  });
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerId !== stickId) return;
    let dx = e.clientX - sx;
    let dy = e.clientY - sy;
    const d = Math.hypot(dx, dy);
    base.classList.toggle('hurry', d > STICK_RADIUS * 1.5);
    if (d > STICK_RADIUS) {
      dx *= STICK_RADIUS / d;
      dy *= STICK_RADIUS / d;
    }
    knob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
  });
  const endStick = (e) => {
    if (e.pointerId !== stickId) return;
    stickId = null;
    base.classList.remove('show', 'hurry');
  };
  canvas.addEventListener('pointerup', endStick);
  canvas.addEventListener('pointercancel', endStick);

  // ── Buttons ──
  /** A button that counts as held while a finger is on it. */
  const hold = (el, code) => {
    const press = (on) => (e) => {
      e.preventDefault();
      el.classList.toggle('down', on);
      player.touchKey(code, on);
    };
    el.addEventListener('pointerdown', (e) => {
      el.setPointerCapture?.(e.pointerId);
      press(true)(e);
    });
    el.addEventListener('pointerup', press(false));
    el.addEventListener('pointercancel', press(false));
    el.addEventListener('lostpointercapture', () => {
      el.classList.remove('down');
      player.touchKey(code, false);
    });
  };
  const jump = root.querySelector('[data-touch="jump"]');
  const sink = root.querySelector('[data-touch="down"]');
  const fly = root.querySelector('[data-touch="fly"]');
  hold(jump, 'TouchJump');
  hold(sink, 'TouchDown');

  const showFlying = () => {
    const on = player.flying;
    fly.classList.toggle('on', on);
    jump.textContent = on ? 'UP' : 'JUMP';
    sink.hidden = !on;
  };
  if (CONFIG.spectator.enabled) {
    fly.addEventListener('click', () => {
      player.setFlying(!player.flying);
      showFlying();
    });
  } else {
    fly.remove();
  }
  showFlying();

  const settings = root.querySelector('[data-touch="settings"]');
  if (gui) settings.addEventListener('click', () => gui.show(gui._hidden));
  else settings.remove();

  // The map button lives with the other buttons on a touch screen.
  const mapButton = document.getElementById('map-button');
  if (mapButton) root.querySelector('.top').prepend(mapButton);

  // ── Keep the page itself still: no pinch-zoom, long-press menus or text selection ──
  for (const type of ['gesturestart', 'gesturechange', 'contextmenu']) document.addEventListener(type, (e) => e.preventDefault());
  document.addEventListener('selectstart', (e) => {
    if (!e.target.closest?.('.lil-gui')) e.preventDefault();
  });

  // Phones report the new size a moment after turning: look again once it settles.
  addEventListener('orientationchange', () => setTimeout(() => dispatchEvent(new Event('resize')), 300));

  return {
    /** On the first tap: full screen where allowed (not on iPhone), and keep the screen awake while you wander. */
    begin() {
      root.classList.add('show');
      const el = document.documentElement;
      if (el.requestFullscreen && !document.fullscreenElement) el.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
      let lock = null;
      const awake = () => {
        if (!navigator.wakeLock || document.hidden || lock) return;
        navigator.wakeLock
          .request('screen')
          .then((l) => {
            lock = l;
            l.addEventListener('release', () => (lock = null));
          })
          .catch(() => {});
      };
      awake();
      document.addEventListener('visibilitychange', awake);
    },
  };
}
