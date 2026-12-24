// jsdom draws nothing: sizes come from `data-rect="x,y,width,height"`, and popovers are simulated.
import { beforeEach, vi } from "vitest";

const DEFAULT_RECT = [100, 100, 240, 32];

function rectOf(el: Element): DOMRect {
  const style = (el as HTMLElement).style;
  if (el.hasAttribute("popover")) {
    const at = (name: string) => Number.parseFloat(style.getPropertyValue(name)) || 0;
    return new DOMRect(at("left"), at("top"), at("width"), 90);
  }
  const [x, y, w, h] = el.getAttribute("data-rect")?.split(",").map(Number) ?? DEFAULT_RECT;
  return new DOMRect(x, y, w, h);
}

class Rect {
  constructor(
    public x: number,
    public y: number,
    public width: number,
    public height: number,
  ) {}
  get left() {
    return this.x;
  }
  get top() {
    return this.y;
  }
  get right() {
    return this.x + this.width;
  }
  get bottom() {
    return this.y + this.height;
  }
}

/** Elements the page put over the menu. */
export const covers: Element[] = [];

// eslint-disable-next-line @typescript-eslint/unbound-method
const matches = Element.prototype.matches;
const all = document.querySelectorAll.bind(document);
const styleOf = window.getComputedStyle.bind(window);
// eslint-disable-next-line @typescript-eslint/unbound-method
const inFragment = DocumentFragment.prototype.querySelectorAll;

const simulated = (selector: string) =>
  selector
    .replace(":popover-open", "[data-open]")
    .replace(":modal", "[data-modal]")
    .replace(":active-view-transition", "[data-transition]");

export function simulateLayout() {
  beforeEach(() => {
    covers.length = 0;
    vi.stubGlobal("DOMRect", Rect);
    Element.prototype.getBoundingClientRect = function () {
      return rectOf(this);
    };
    Element.prototype.checkVisibility = function () {
      const hidden = (el: Element | null): boolean => {
        if (el === null) return false;
        const style = getComputedStyle(el);
        return (
          style.display === "none" || style.visibility === "hidden" || hidden(el.parentElement)
        );
      };
      return this.isConnected && !hidden(this);
    };
    HTMLElement.prototype.showPopover = function () {
      this.toggleAttribute("data-open", true);
    };
    HTMLElement.prototype.hidePopover = function () {
      this.toggleAttribute("data-open", false);
    };
    vi.spyOn(Element.prototype, "matches").mockImplementation(function (this: Element, selector) {
      return matches.call(this, simulated(selector));
    });
    vi.spyOn(document, "querySelectorAll").mockImplementation((selector: string) =>
      all(simulated(selector)),
    );
    vi.spyOn(DocumentFragment.prototype, "querySelectorAll").mockImplementation(function (
      this: DocumentFragment,
      selector: string,
    ) {
      return inFragment.call(this, simulated(selector));
    });
    vi.spyOn(window, "getComputedStyle").mockImplementation((el, pseudo) => {
      if (!pseudo) return styleOf(el);
      const content = el.getAttribute(`data-${pseudo.slice(2)}`) ?? "none";
      return { content } as CSSStyleDeclaration;
    });
    document.elementsFromPoint = () => [
      ...covers,
      ...all("[data-open]"),
      document.body,
      document.documentElement,
    ];
    document.body.innerHTML = "";
    document.documentElement.removeAttribute("style");
    document.body.removeAttribute("style");
  });
}
