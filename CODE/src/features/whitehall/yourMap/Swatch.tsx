import { type Brush, look } from "./brushes";

export function Swatch({ brush }: { brush: Brush }) {
  const { className, style } = look(brush.style, brush.round);
  return <span className={`ym-sw ${className}`} style={style} aria-hidden="true" />;
}
