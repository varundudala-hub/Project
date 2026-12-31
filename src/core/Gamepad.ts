/** Polls controllers using the browser's "standard" mapping (Xbox, PlayStation and most others). */
export const PAD = {
  A: 0,
  B: 1,
  X: 2,
  Y: 3,
  LB: 4,
  RB: 5,
  LT: 6,
  RT: 7,
  BACK: 8,
  START: 9,
  UP: 12,
  DOWN: 13,
  LEFT: 14,
  RIGHT: 15,
} as const;

export interface PadState {
  stickX: number; // right is positive
  stickY: number; // down is positive
  leftTrigger: number;
  rightTrigger: number;
  held: boolean[];
  pressed: boolean[]; // went down this frame
}

const DEADZONE = 0.15;
const axis = (value = 0): number =>
  Math.abs(value) < DEADZONE
    ? 0
    : (Math.sign(value) * (Math.abs(value) - DEADZONE)) / (1 - DEADZONE);

export class GamepadInput {
  private states: PadState[] = [];

  /** Call once per rendered frame. */
  public poll(): void {
    const pads = Array.from(navigator.getGamepads?.() ?? []).filter(
      (pad): pad is Gamepad => !!pad && pad.connected
    );
    this.states = pads.map((pad, i) => {
      const held = pad.buttons.map((b) => b.pressed || b.value > 0.5);
      const before = this.states[i]?.held ?? [];
      return {
        stickX: axis(pad.axes[0]),
        stickY: axis(pad.axes[1]),
        leftTrigger: pad.buttons[PAD.LT]?.value ?? 0,
        rightTrigger: pad.buttons[PAD.RT]?.value ?? 0,
        held,
        pressed: held.map((down, k) => down && !before[k]),
      };
    });
  }

  public get(index: number): PadState | undefined {
    return this.states[index];
  }
}

/**
 * Lets a controller drive the menus: stick or D-pad moves the highlight,
 * A clicks, B presses the screen's close or back button.
 */
export class GamepadMenu {
  private repeatAt = 0;

  public update(pad: PadState, now: number): void {
    const items = Array.from(
      document.querySelectorAll<HTMLElement>('button, input, select')
    ).filter((el) => {
      // Drill buttons have their own controller shortcuts.
      if (el.closest('#hud-training-bar')) return false;
      const box = el.getBoundingClientRect();
      if (box.width === 0 || getComputedStyle(el).visibility === 'hidden') return false;
      // Skip anything covered by an overlay.
      const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      return !top || el.contains(top);
    });
    if (items.length === 0) return;

    const current = document.activeElement as HTMLElement;
    const index = items.indexOf(current);

    // A new screen: highlight its main button right away, so A never picks "close" by surprise.
    if (index < 0) {
      const main =
        items.find((el) => el.classList.contains('btn-primary') && !/^(on|off)$/i.test(el.textContent?.trim() ?? '')) ??
        items.find((el) => !/close|back|cancel|quit|done|^(on|off)$/i.test(el.textContent ?? '')) ??
        items[0];
      main.focus({ focusVisible: true } as FocusOptions);
      return;
    }

    const up = pad.held[PAD.UP] || pad.stickY < -0.5;
    const down = pad.held[PAD.DOWN] || pad.stickY > 0.5;
    const left = pad.held[PAD.LEFT] || pad.stickX < -0.5;
    const right = pad.held[PAD.RIGHT] || pad.stickX > 0.5;

    if (current instanceof HTMLInputElement && current.type === 'range' && (left || right)) {
      if (now >= this.repeatAt) {
        if (right) current.stepUp();
        else current.stepDown();
        current.dispatchEvent(new Event('input', { bubbles: true }));
        current.dispatchEvent(new Event('change', { bubbles: true }));
        this.repeatAt = now + 120;
      }
    } else if (up || down || left || right) {
      if (now >= this.repeatAt) {
        const step = down || right ? 1 : -1;
        const next = (index + step + items.length) % items.length;
        items[next].focus({ focusVisible: true } as FocusOptions);
        this.repeatAt = now + (this.repeatAt === 0 ? 400 : 200);
      }
    } else {
      this.repeatAt = 0;
    }

    if (pad.pressed[PAD.A]) current.click();
    if (pad.pressed[PAD.B]) {
      items.find((el) => /close|back|cancel|resume|done/i.test(el.textContent ?? ''))?.click();
    }
  }
}
