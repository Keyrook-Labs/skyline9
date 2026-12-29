import type { CSSProperties } from 'react';
import { QR_QUIET, qrRuns, type QrCode } from './game/qr';

interface Props {
  code: QrCode;
  /** Whole CSS pixels per module. */
  px: number;
  link: string;
  className: string;
  style?: CSSProperties;
}

/** A dark-on-white QR symbol with its quiet zone, in both palettes, so any phone camera reads it. */
export default function QrSvg({ code, px, link, className, style }: Props) {
  const side = code.size + 2 * QR_QUIET;
  return (
    <svg className={className} style={style} width={side * px} height={side * px} viewBox={`0 0 ${side} ${side}`} shapeRendering="crispEdges" role="img" aria-label={`QR code: ${link}`}>
      <rect width={side} height={side} className="qr-quiet" />
      <path d={qrRuns(code).map((r) => `M${r.x + QR_QUIET} ${r.y + QR_QUIET}h${r.w}v1h-${r.w}z`).join('')} className="qr-dark" />
    </svg>
  );
}
