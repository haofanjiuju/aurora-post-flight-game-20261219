// input-controls.js — keyboard and mouse for the courier: WASD / arrows to
// pitch and bank, Shift/Ctrl or +/- for throttle, Space for flaps and
// airbrake, B to drop cargo, C for the cockpit, and the mouse as a second
// stick (move it off centre to steer, wheel for throttle, click buttons).

export class FlightControls {
  constructor(canvas, callbacks) {
    this.canvas = canvas;
    this.callbacks = callbacks;
    this.keys = new Set();
    this.mouseSteer = { active: false, pitch: 0, roll: 0 };
    this.mouseDown = false;
    this.lastMouse = { x: 0, y: 0 };
    this.bindKeyboard();
    this.bindMouse();
  }

  bindKeyboard() {
    window.addEventListener('keydown', (event) => {
      const code = event.code;
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(code)) {
        event.preventDefault();
      }
      if (event.repeat) return;
      this.keys.add(code);
      const action = {
        KeyB: 'dropCargo',
        KeyC: 'toggleCamera',
        KeyM: 'toggleMute',
        KeyP: 'togglePause',
        Escape: 'togglePause',
        KeyR: 'restart',
        Enter: 'confirm',
        Digit1: 'choose1',
        Digit2: 'choose2',
        Digit3: 'choose3',
        Digit4: 'choose4',
      }[code];
      if (action) this.callbacks.onAction?.(action);
    });
    window.addEventListener('keyup', (event) => {
      this.keys.delete(event.code);
    });
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.mouseSteer.active = false;
    });
  }

  bindMouse() {
    const canvas = this.canvas;
    canvas.addEventListener('mousedown', (event) => {
      this.mouseDown = true;
      this.lastMouse = { x: event.clientX, y: event.clientY };
      this.callbacks.onFirstGesture?.();
    });
    window.addEventListener('mouseup', () => {
      this.mouseDown = false;
      this.mouseSteer.active = false;
      this.mouseSteer.pitch = 0;
      this.mouseSteer.roll = 0;
    });
    window.addEventListener('mousemove', (event) => {
      if (!this.mouseDown) return;
      // Dragging is the stick: pull down to climb, push up to dive, drag
      // sideways to bank. Releasing recentres it, like letting go.
      const dx = event.clientX - this.lastMouse.x;
      const dy = event.clientY - this.lastMouse.y;
      this.mouseSteer.active = true;
      this.mouseSteer.roll = clamp(this.mouseSteer.roll + dx * 0.012, -1, 1);
      this.mouseSteer.pitch = clamp(this.mouseSteer.pitch + dy * 0.010, -1, 1);
      this.lastMouse = { x: event.clientX, y: event.clientY };
    });
    canvas.addEventListener('wheel', (event) => {
      event.preventDefault();
      this.callbacks.onThrottleWheel?.(event.deltaY < 0 ? 0.09 : -0.09);
    }, { passive: false });
    canvas.addEventListener('touchstart', () => this.callbacks.onFirstGesture?.(), { passive: true });
  }

  // One frame of pilot intent for stepFlight. Keyboard wins; the mouse
  // stick fills in whichever axis the keys are not touching.
  readInput() {
    const keys = this.keys;
    let pitchInput = 0;
    let rollInput = 0;
    if (keys.has('KeyW') || keys.has('ArrowUp')) pitchInput += 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) pitchInput -= 1;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) rollInput -= 1;
    if (keys.has('KeyD') || keys.has('ArrowRight')) rollInput += 1;
    if (pitchInput === 0 && this.mouseSteer.active) pitchInput = this.mouseSteer.pitch;
    if (rollInput === 0 && this.mouseSteer.active) rollInput = this.mouseSteer.roll;
    let throttleRate = 0;
    if (keys.has('ShiftLeft') || keys.has('ShiftRight') || keys.has('Equal')) throttleRate += 0.85;
    if (keys.has('ControlLeft') || keys.has('ControlRight') || keys.has('Minus')) throttleRate -= 0.85;
    return {
      pitchInput: clamp(pitchInput, -1, 1),
      rollInput: clamp(rollInput, -1, 1),
      throttleRate,
      brake: keys.has('Space'),
    };
  }
}

function clamp(value, low, high) {
  return Math.max(low, Math.min(high, value));
}

export const CONTROL_HELP = [
  ['W / ↑', 'climb'],
  ['S / ↓', 'descend'],
  ['A D / ← →', 'bank & turn'],
  ['Shift / Ctrl', 'throttle up / down'],
  ['Mouse drag', 'stick (pull = climb)'],
  ['Mouse wheel', 'throttle'],
  ['Space', 'flaps & airbrake'],
  ['B', 'drop cargo crate'],
  ['C', 'cockpit / chase camera'],
  ['P or Esc', 'pause'],
  ['M', 'mute'],
  ['R', 'restart sortie'],
];
