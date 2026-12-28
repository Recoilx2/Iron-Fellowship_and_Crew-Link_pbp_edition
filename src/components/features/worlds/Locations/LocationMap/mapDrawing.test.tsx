import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

import { MapBackgroundImage, MapCellLabel } from "./mapDrawing";

// Seam under test: the drawing pieces the world map and the playset map
// preview share, seen as the SVG they produce.
describe("MapBackgroundImage", () => {
  it("fills the map with the image, cropped to fit, and ignores the pointer", () => {
    const html = renderToStaticMarkup(
      <svg>
        <MapBackgroundImage url="blob:map.png" width={300} height={200} />
      </svg>,
    );
    expect(html).toContain('href="blob:map.png"');
    expect(html).toContain('width="300"');
    expect(html).toContain('height="200"');
    expect(html).toContain('preserveAspectRatio="xMidYMid slice"');
    expect(html).toContain("pointer-events:none");
  });
});

describe("MapCellLabel", () => {
  const label = (overrides: Partial<Parameters<typeof MapCellLabel>[0]> = {}) =>
    renderToStaticMarkup(
      <svg>
        <MapCellLabel
          x={50}
          y={60}
          hexSize={20}
          name="Harbour"
          hasBackgroundImage={false}
          ariaHidden={false}
          {...overrides}
        />
      </svg>,
    );

  it("writes the name above the cell centre", () => {
    const html = label();
    expect(html).toContain(">Harbour</text>");
    expect(html).toContain('x="50"');
    // Default label size is three quarters of the default hex size (15).
    expect(html).toContain('y="45"');
    expect(html).toContain('font-size="15"');
  });

  it("outlines the name more strongly over a background image", () => {
    expect(label()).toContain("stroke-opacity:60%");
    expect(label({ hasBackgroundImage: true })).toContain(
      "stroke-opacity:100%",
    );
  });

  it("hides the label from assistive technology when asked", () => {
    expect(label({ ariaHidden: true })).toContain('aria-hidden="true"');
    expect(label()).toContain('aria-hidden="false"');
  });

  it("grows the label with the hex size, but less than in proportion", () => {
    const size = (hexSize: number) =>
      Number(/font-size="([\d.]+)"/.exec(label({ hexSize }))?.[1]);
    expect(size(40)).toBeGreaterThan(size(20));
    expect(size(40)).toBeLessThan(size(20) * 2);
  });
});
