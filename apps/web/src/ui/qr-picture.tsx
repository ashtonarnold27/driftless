import { useMemo, useState } from 'react';
import { qrCode } from './qr.ts';

/** A link for the camera of a phone, folded away until somebody asks for it. */
export function QrPicture({ text }: { text: string }) {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <details className="qr" onToggle={(event) => setIsOpen(event.currentTarget.open)}>
      <summary>Or scan it with a phone</summary>
      {isOpen && <Code text={text} />}
    </details>
  );
}

/** Scanners want light around a code, this many modules of it. */
const MARGIN = 4;

function Code({ text }: { text: string }) {
  const { path, size } = useMemo(() => {
    const code = qrCode(text);
    const cells = code.flatMap((row, y) =>
      row.flatMap((isDark, x) => (isDark ? [`M${x + MARGIN} ${y + MARGIN}h1v1h-1z`] : [])),
    );
    return { path: cells.join(''), size: code.length + MARGIN * 2 };
  }, [text]);
  return (
    <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label="QR code of the link">
      <path d={path} shapeRendering="crispEdges" />
    </svg>
  );
}
