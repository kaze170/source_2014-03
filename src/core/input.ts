// Keyboard / pointer input with per-frame "just pressed" tracking.

export class Input {
  down = new Set<string>();
  private justPressed = new Set<string>();
  private justReleased = new Set<string>();
  mouse = { x: 0, y: 0, down: false, clicked: false, rclicked: false };
  wheel = 0;

  constructor(target: HTMLElement = document.body) {
    window.addEventListener("keydown", (e) => {
      if (!e.repeat) this.justPressed.add(e.code);
      this.down.add(e.code);
      if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(e.code)) e.preventDefault();
    });
    window.addEventListener("keyup", (e) => {
      this.down.delete(e.code);
      this.justReleased.add(e.code);
    });
    const rect = () => target.getBoundingClientRect();
    target.addEventListener("pointermove", (e) => {
      const r = rect();
      this.mouse.x = e.clientX - r.left;
      this.mouse.y = e.clientY - r.top;
    });
    target.addEventListener("pointerdown", (e) => {
      this.mouse.down = true;
      if (e.button === 0) this.mouse.clicked = true;
      if (e.button === 2) this.mouse.rclicked = true;
    });
    window.addEventListener("pointerup", () => { this.mouse.down = false; });
    target.addEventListener("contextmenu", (e) => e.preventDefault());
    target.addEventListener("wheel", (e) => { this.wheel += e.deltaY; e.preventDefault(); }, { passive: false });
  }

  isDown(code: string): boolean { return this.down.has(code); }
  pressed(code: string): boolean { return this.justPressed.has(code); }
  released(code: string): boolean { return this.justReleased.has(code); }

  // any of a list pressed
  anyDown(...codes: string[]): boolean { return codes.some((c) => this.down.has(c)); }
  anyPressed(...codes: string[]): boolean { return codes.some((c) => this.justPressed.has(c)); }

  // call at end of frame
  endFrame() {
    this.justPressed.clear();
    this.justReleased.clear();
    this.mouse.clicked = false;
    this.mouse.rclicked = false;
    this.wheel = 0;
  }
}
