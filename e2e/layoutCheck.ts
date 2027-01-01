import type { Locator, Page } from "@playwright/test";

/**
 * The shared layout check for setup screens (ticket #722, spec #707).
 *
 * Call it from a Playwright spec once a screen has loaded, with the page
 * and the screen's main action. It throws, naming the first offending
 * element, when:
 *
 * 1. the document scrolls sideways (wider than the viewport);
 * 2. the main action is not fully in view on load, with the page not
 *    scrolled;
 * 3. a visible control is under 44 px either way. A control is a button,
 *    icon button, toggle button, tab, switch, checkbox, radio, list item
 *    or menu item (the kinds the theme's phone touch rule sizes), or a
 *    standalone link. A link inside running text is not one — including
 *    a link rendered as a button (MUI Link as a button, for Datasworn
 *    references in asset text): screens size standalone links
 *    themselves. A checkbox or radio with a label is measured by its
 *    label, since tapping the label works. A control covered by an
 *    open dialog is behind its backdrop, so it is not measured either
 *    (as with overlaps in 4); inside the dialog still counts. A
 *    disabled control cannot be tapped at all, so it is not measured
 *    either (read-only meter segments on the assets tab, #739);
 * 4. a label or heading is clipped (its scroll width exceeds its client
 *    width under overflow clipping) or overlaps a neighbouring label,
 *    heading or control, comparing the rects as painted (clipped by
 *    the viewport and clipping ancestors, so a heading straddling a
 *    scroll box's edge does not "overlap" the bar below the box). A
 *    fixed bar (the phone bottom navigation) over page text does not
 *    count: it covers whatever scrolls under it by design, so only
 *    overlaps among the page's own content do.
 *
 * `touchSize: false` skips check 3, for the 1440x900 run where desktop
 * controls keep their desktop size. The other checks still run.
 */
export const TOUCH_TARGET_PX = 44;

export interface LayoutCheckOptions {
  touchSize?: boolean;
}

export async function layoutCheck(
  page: Page,
  mainAction: Locator,
  options: LayoutCheckOptions = {}
): Promise<void> {
  const touchSize = options.touchSize ?? true;
  const handle = await mainAction.elementHandle();
  if (!handle) {
    throw new Error("layoutCheck: the main action is not on the page");
  }
  const failure = await page.evaluate(
    ({ main, checkTouchSize, minimum }) => {
      const describe = (el: Element): string => {
        const text = (el.textContent ?? "").trim().replace(/\s+/g, " ");
        const label = el.getAttribute("aria-label");
        const id = el.id ? `#${el.id}` : "";
        const named = label ?? text;
        return `<${el.tagName.toLowerCase()}${id}>${
          named ? ` "${named.slice(0, 40)}"` : ""
        }`;
      };
      const size = (rect: DOMRect) =>
        `${Math.round(rect.width * 10) / 10} x ${Math.round(rect.height * 10) / 10} px`;
      const isVisible = (el: Element): boolean => {
        const rect = el.getBoundingClientRect();
        return (
          rect.width > 0 &&
          rect.height > 0 &&
          (el as HTMLElement).checkVisibility({ checkVisibilityCSS: true })
        );
      };

      // 1. No horizontal scroll.
      const viewportWidth = document.documentElement.clientWidth;
      const documentWidth = Math.max(
        document.documentElement.scrollWidth,
        document.body.scrollWidth
      );
      if (documentWidth > viewportWidth) {
        return `the page scrolls sideways: ${documentWidth} px wide in a ${viewportWidth} px viewport`;
      }

      // 2. The main action is fully in view on load, unscrolled.
      if (window.scrollX !== 0 || window.scrollY !== 0) {
        return `the page is scrolled (${window.scrollX}, ${window.scrollY}) on load`;
      }
      const mainRect = main.getBoundingClientRect();
      if (
        mainRect.width === 0 ||
        mainRect.height === 0 ||
        mainRect.top < 0 ||
        mainRect.left < 0 ||
        mainRect.bottom > window.innerHeight ||
        mainRect.right > window.innerWidth
      ) {
        return `the main action ${describe(main)} is not in view without scrolling (top ${Math.round(
          mainRect.top
        )}, bottom ${Math.round(mainRect.bottom)} px in a ${window.innerHeight} px viewport)`;
      }

      // 3. Controls are at least 44 px each way.
      const controlSelector = [
        "button",
        "[role='button']",
        "[role='tab']",
        "[role='switch']",
        "[role='checkbox']",
        "[role='radio']",
        "[role='menuitem']",
        "[role='menuitemcheckbox']",
        "[role='menuitemradio']",
        "[role='option']",
        "input[type='checkbox']",
        "input[type='radio']",
        ".MuiButton-root",
        ".MuiIconButton-root",
        ".MuiToggleButton-root",
        ".MuiTab-root",
        ".MuiSwitch-root",
        ".MuiListItemButton-root",
        ".MuiMenuItem-root",
        "a[href]",
      ].join(", ");

      // A link is "inside running text" when text or other inline
      // content of its own sits beside it — in its nearest block
      // ancestor, or in an inline ancestor on the way up (an inline
      // paragraph holds the text beside the link, while its block
      // ancestor holds only the paragraph: #739, "Face Death").
      const isInRunningText = (link: Element): boolean => {
        const inlineChain: Element[] = [];
        let block: Element | null = link.parentElement;
        while (block) {
          const display = getComputedStyle(block).display;
          if (display !== "inline" && display !== "contents") {
            break;
          }
          inlineChain.push(block);
          block = block.parentElement;
        }
        const holders = block ? [...inlineChain, block] : inlineChain;
        for (const holder of holders) {
          for (const node of Array.from(holder.childNodes)) {
            if (node === link || node.contains(link)) {
              continue;
            }
            if (node.nodeType === Node.TEXT_NODE) {
              if ((node.textContent ?? "").trim() !== "") {
                return true;
              }
            } else if (node instanceof Element) {
              const display = getComputedStyle(node).display;
              const isOtherLink = node.matches("a[href]");
              if (
                display === "inline" &&
                !isOtherLink &&
                (node.textContent ?? "").trim() !== ""
              ) {
                return true;
              }
            }
          }
        }
        return false;
      };

      // Tapping a checkbox or radio's label works, so the label's box
      // counts. The input itself is often an invisible overlay.
      const touchRect = (el: Element): DOMRect => {
        if (el instanceof HTMLInputElement && el.labels?.length) {
          const label = Array.from(el.labels).find(isVisible);
          if (label) {
            return label.getBoundingClientRect();
          }
        }
        return el.getBoundingClientRect();
      };

      // A control on the page covered by an open dialog sits behind
      // its backdrop: not tappable, and not part of the screen being
      // checked (the form). Controls inside the dialog still count.
      const openDialogs = Array.from(
        document.querySelectorAll('[role="dialog"]')
      ).filter(isVisible);
      const coveredByDialog = (el: Element): boolean =>
        openDialogs.length > 0 &&
        !openDialogs.some((dialog) => dialog.contains(el));

      if (checkTouchSize) {
        for (const el of Array.from(document.querySelectorAll(controlSelector))) {
          if (!isVisible(el) || coveredByDialog(el)) {
            continue;
          }
          // A disabled control cannot be tapped, so its size is not a
          // touch target (read-only track segments, #739).
          if (
            el.hasAttribute("disabled") ||
            el.getAttribute("aria-disabled") === "true"
          ) {
            continue;
          }
          const isTextLink =
            el.matches("a[href]") &&
            !el.matches(".MuiButton-root, .MuiIconButton-root, [role='button']");
          // Datasworn references render as a link-button (MUI Link
          // component="button"): a link in running text, not a control.
          const isLinkButton =
            el.matches(".MuiLink-root") &&
            !el.matches(".MuiButton-root, .MuiIconButton-root");
          if ((isTextLink || isLinkButton) && isInRunningText(el)) {
            continue;
          }
          const rect = touchRect(el);
          if (rect.width <= 0 || rect.height <= 0) {
            continue;
          }
          if (rect.width + 0.01 < minimum || rect.height + 0.01 < minimum) {
            return `the control ${describe(el)} is ${size(rect)}, under ${minimum} px each way`;
          }
        }
      }

      // 4. No label or heading is clipped or overlapped.
      const textSelector = [
        "h1",
        "h2",
        "h3",
        "h4",
        "h5",
        "h6",
        "[role='heading']",
        "label",
        "legend",
        ".MuiFormLabel-root",
        ".MuiInputLabel-root",
      ].join(", ");
      const texts = Array.from(document.querySelectorAll(textSelector)).filter(
        isVisible
      );
      for (const el of texts) {
        const style = getComputedStyle(el);
        if (style.display === "inline") {
          continue;
        }
        const clipsX = style.overflowX !== "visible";
        const clipsY = style.overflowY !== "visible";
        if (clipsX && el.scrollWidth > el.clientWidth + 1) {
          return `the text ${describe(el)} is clipped: ${el.scrollWidth} px of text in ${el.clientWidth} px`;
        }
        if (clipsY && el.scrollHeight > el.clientHeight + 1) {
          return `the text ${describe(el)} is clipped: ${el.scrollHeight} px of text in ${el.clientHeight} px`;
        }
      }
      const isInFixedBar = (el: Element): boolean => {
        for (let node: Element | null = el; node; node = node.parentElement) {
          if (getComputedStyle(node).position === "fixed") {
            return true;
          }
        }
        return false;
      };
      const neighbours = Array.from(
        new Set([...texts, ...Array.from(document.querySelectorAll(controlSelector))])
      ).filter(isVisible);
      // An open modal dialog covers the page behind its backdrop: a
      // heading inside it and a control of the covered page share
      // viewport coordinates without either being seen over the other,
      // so only pairs on the same side of a dialog can overlap (#737,
      // the full-screen phone form under the shell's top bar).
      const dialogOf = (el: Element): Element | null =>
        el.closest('[role="dialog"]');
      // Painting is clipped by the viewport and by any ancestor with
      // clipping overflow, but a raw bounding rect is not: a heading
      // straddling the bottom of a scroll box extends (invisibly)
      // into the sibling bar below it (#739, "Abilities" over the
      // form footer). Compare the rects that are actually painted.
      const clippedRect = (el: Element) => {
        const rect = el.getBoundingClientRect();
        let top = Math.max(rect.top, 0);
        let bottom = Math.min(rect.bottom, window.innerHeight);
        let left = Math.max(rect.left, 0);
        let right = Math.min(rect.right, window.innerWidth);
        // An absolutely positioned element is clipped only by its
        // containing block (the nearest positioned ancestor), and a
        // fixed one only by the viewport: ancestors beyond that do
        // not clip it, however they overflow.
        const position = getComputedStyle(el).position;
        for (
          let node: Element | null = el.parentElement;
          node;
          node = node.parentElement
        ) {
          if (position === "fixed") {
            break;
          }
          const style = getComputedStyle(node);
          const isContainingBlock = style.position !== "static";
          if (position === "absolute" && !isContainingBlock) {
            continue;
          }
          const clipsY = /hidden|scroll|auto|clip/.test(style.overflowY);
          const clipsX = /hidden|scroll|auto|clip/.test(style.overflowX);
          if (clipsX || clipsY) {
            const box = node.getBoundingClientRect();
            if (clipsY) {
              top = Math.max(top, box.top);
              bottom = Math.min(bottom, box.bottom);
            }
            if (clipsX) {
              left = Math.max(left, box.left);
              right = Math.min(right, box.right);
            }
          }
          if (position === "absolute" && isContainingBlock) {
            break;
          }
        }
        return { top, bottom, left, right };
      };
      const clippedCache = new Map<Element, ReturnType<typeof clippedRect>>();
      const paintedRect = (el: Element) => {
        const cached = clippedCache.get(el);
        if (cached) {
          return cached;
        }
        const rect = clippedRect(el);
        clippedCache.set(el, rect);
        return rect;
      };
      for (const el of texts) {
        const rect = paintedRect(el);
        const own = el instanceof HTMLLabelElement ? el.control : null;
        for (const other of neighbours) {
          if (
            other === el ||
            other === own ||
            el.contains(other) ||
            other.contains(el) ||
            dialogOf(el) !== dialogOf(other)
          ) {
            continue;
          }
          if (isInFixedBar(other) && !isInFixedBar(el)) {
            continue;
          }
          const otherRect = paintedRect(other);
          const overlapX =
            Math.min(rect.right, otherRect.right) -
            Math.max(rect.left, otherRect.left);
          const overlapY =
            Math.min(rect.bottom, otherRect.bottom) -
            Math.max(rect.top, otherRect.top);
          if (overlapX > 1 && overlapY > 1) {
            return `the text ${describe(el)} overlaps ${describe(other)}`;
          }
        }
      }
      return null;
    },
    { main: handle, checkTouchSize: touchSize, minimum: TOUCH_TARGET_PX }
  );
  if (failure) {
    throw new Error(`layoutCheck: ${failure}`);
  }
}
