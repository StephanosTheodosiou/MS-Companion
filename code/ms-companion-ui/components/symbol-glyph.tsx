import React from 'react';
import Svg, { Circle, Path } from 'react-native-svg';

interface Glyph {
  path: string;
  dot?: { x: number; y: number };
}

export const SYMBOL_GLYPHS: Glyph[] = [
  { path: 'M25 80 V45 A25 25 0 0 1 75 45 V80' },
  { path: 'M65 20 H35 V80 H65', dot: { x: 60, y: 50 } },
  { path: 'M20 30 L50 55 L80 30 M20 55 L50 80 L80 55' },
  { path: 'M50 15 V85 M25 35 H75 M35 68 H65' },
  { path: 'M15 50 Q32 18 50 50 T85 50' },
  { path: 'M20 25 H80 L50 80 Z', dot: { x: 50, y: 42 } },
  { path: 'M72 28 H28 V72 H62 V48 H46' },
  { path: 'M50 18 L74 42 L50 66 L26 42 Z M50 66 V86' },
  { path: 'M18 78 H38 V55 H60 V32 H82' },
];

export function SymbolGlyph({
  index,
  size,
  color,
}: {
  index: number;
  size: number;
  color: string;
}) {
  const glyph = SYMBOL_GLYPHS[index];
  return (
    <Svg width={size} height={size} viewBox="0 0 100 100">
      <Path
        d={glyph.path}
        stroke={color}
        strokeWidth={9}
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
      {glyph.dot ? <Circle cx={glyph.dot.x} cy={glyph.dot.y} r={7} fill={color} /> : null}
    </Svg>
  );
}
