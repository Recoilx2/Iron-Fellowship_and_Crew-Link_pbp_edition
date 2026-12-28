import { DEFAULT_MAP_HEX_SIZE } from "./mapDimensions";

/**
 * The drawing pieces the world location map and the playset map preview
 * share: the background image and a cell's name label (`hexGrid.ts` holds
 * where each hex cell sits). Each map keeps its own state and interaction.
 */

const DEFAULT_LABEL_SIZE = (DEFAULT_MAP_HEX_SIZE * 3) / 4;
const LABEL_SCALE_EXPONENT = 0.75;

export function MapBackgroundImage(props: {
  url: string;
  width: number;
  height: number;
}) {
  return (
    <image
      width={props.width}
      height={props.height}
      href={props.url}
      preserveAspectRatio={"xMidYMid slice"}
      style={{ background: "none", pointerEvents: "none" }}
      x={0}
      y={0}
    />
  );
}

/** A cell's name, drawn above its centre with an outline for legibility. */
export function MapCellLabel(props: {
  x: number;
  y: number;
  hexSize: number;
  name: string;
  hasBackgroundImage: boolean;
  ariaHidden: boolean;
}) {
  const labelSize =
    DEFAULT_LABEL_SIZE *
    Math.pow(props.hexSize / DEFAULT_MAP_HEX_SIZE, LABEL_SCALE_EXPONENT);
  const labelOutlineWidth = Math.max(1.5, labelSize / 9);
  return (
    <g aria-hidden={props.ariaHidden}>
      <text
        x={props.x}
        y={props.y - labelSize}
        fontSize={labelSize}
        textAnchor="middle"
        fill={"#fff"}
        style={{
          background: "none",
          pointerEvents: "none",
          paintOrder: "stroke",
          stroke: "#000000",
          strokeOpacity: props.hasBackgroundImage ? "100%" : "60%",
          strokeWidth: labelOutlineWidth,
          strokeLinecap: "butt",
          strokeLinejoin: "miter",
        }}
        strokeWidth={labelOutlineWidth}
        color={"#000"}
      >
        {props.name}
      </text>
    </g>
  );
}
