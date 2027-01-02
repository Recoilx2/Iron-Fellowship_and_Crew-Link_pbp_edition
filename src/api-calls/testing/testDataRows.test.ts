// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { readTextWithoutOtherSpecsRows } from "../../../e2e/testDataRows";

/**
 * Ticket #1380: the journey's wording check reads a whole screen, and a
 * screen can list other specs' rows ("E2E ..."). Seam: the helper on
 * sample markup shaped like the Adventures list and the new-campaign
 * chooser. What this catches: another spec's row, in a list or as a
 * card, is left out of the read; the journey's own rows, the app's own
 * text (alerts included) and rows not named "E2E " stay in; the page is
 * put back as it was. What it misses: the real pages' markup, which the
 * browser run covers.
 */

// jsdom has no innerText: the text of what is not display:none.
function visibleText(node: Node): string {
  if (node instanceof HTMLElement && node.style.display === "none") return "";
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? "";
  return Array.from(node.childNodes).map(visibleText).join(" ");
}
const read = (body: HTMLElement) => visibleText(body);

afterEach(() => {
  document.body.innerHTML = "";
});

describe("readTextWithoutOtherSpecsRows", () => {
  it("leaves out another spec's row in a list, keeps the caller's own and plain rows", () => {
    document.body.innerHTML = `
      <ul>
        <li><h2><a>E2E Playset Builder 1</a></h2><span>creator removed</span></li>
        <li><h2><a>The Drowned Coast 7</a></h2></li>
        <li><h2><a>Harbour tales</a></h2></li>
      </ul>`;
    const text = readTextWithoutOtherSpecsRows(["The Drowned Coast 7"], read);
    expect(text).not.toContain("Playset");
    expect(text).not.toContain("creator removed");
    expect(text).toContain("The Drowned Coast 7");
    expect(text).toContain("Harbour tales");
  });

  it("leaves out another spec's card in the chooser but keeps the no-adventure card", () => {
    document.body.innerHTML = `
      <div role="radiogroup" aria-label="Adventure">
        <label><input type="radio"/><span>No adventure (open play)</span></label>
        <label><input type="radio"/><span>E2E Playset Start 3</span><span>A playset for tests</span></label>
        <label><input type="radio"/><span>The Drowned Coast 7</span></label>
      </div>`;
    const text = readTextWithoutOtherSpecsRows(["The Drowned Coast 7"], read);
    expect(text).not.toContain("E2E");
    expect(text).toContain("No adventure (open play)");
    expect(text).toContain("The Drowned Coast 7");
  });

  it("also leaves out the note that follows another spec's card, and only that one", () => {
    document.body.innerHTML = `
      <div>
        <label><input type="radio"/><span>E2E Playset Start 3</span></label>
        <div class="MuiAlert-root">E2E Playset Start 3 suggests Guide rules.</div>
      </div>
      <div>
        <label><input type="radio"/><span>The Drowned Coast 7</span></label>
        <div class="MuiAlert-root">The Drowned Coast 7 suggests Saltmere rules 7.</div>
      </div>
      <div class="MuiAlert-root">Error loading adventures.</div>`;
    const text = readTextWithoutOtherSpecsRows(["The Drowned Coast 7"], read);
    expect(text).not.toMatch(/guide|playset|E2E/i);
    expect(text).toContain("suggests Saltmere rules 7.");
    expect(text).toContain("Error loading adventures.");
  });

  it("never hides a row that holds other rows, so the app's text inside it is still read", () => {
    document.body.innerHTML = `
      <ul>
        <li>E2E Outer
          <p>Start from a playset</p>
          <ul><li>E2E Inner One</li><li>Harbour tales</li></ul>
        </li>
      </ul>`;
    const text = readTextWithoutOtherSpecsRows([], read);
    expect(text).toMatch(/playset/i);
    expect(text).toContain("Harbour tales");
    expect(text).not.toContain("E2E Inner One");
  });

  it("does not hide the app's own alerts or headings, wherever they sit", () => {
    document.body.innerHTML = `
      <h1>Adventures</h1>
      <div class="MuiAlert-root">Error loading adventures.</div>
      <label><input type="radio"/><span>The Drowned Coast 7</span></label>
      <div class="MuiAlert-root">The Drowned Coast 7 suggests Saltmere rules 7.</div>`;
    const text = readTextWithoutOtherSpecsRows(["The Drowned Coast 7"], read);
    expect(text).toContain("Adventures");
    expect(text).toContain("Error loading adventures.");
    expect(text).toContain("suggests Saltmere rules 7.");
  });

  it("still reports a banned word in the app's own text", () => {
    document.body.innerHTML = `<p>Start from a playset</p><li>E2E Playset X</li>`;
    const text = readTextWithoutOtherSpecsRows([], read);
    expect(text).toMatch(/playset/i);
    expect(text).not.toContain("E2E Playset X");
  });

  it("puts every hidden row back", () => {
    document.body.innerHTML = `<ul><li style="color: red">E2E Other 1</li></ul>`;
    readTextWithoutOtherSpecsRows([], read);
    const row = document.querySelector("li") as HTMLElement;
    expect(row.style.display).toBe("");
    expect(row.style.color).toBe("red");
  });
});
