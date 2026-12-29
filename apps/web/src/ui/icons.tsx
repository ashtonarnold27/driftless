import type { Tool } from '@driftless/board';
import type { ReactNode } from 'react';

/** Drawn on a 20 by 20 grid with one line weight, so that they sit together as a set. */
const PATHS = {
  select: <path d="M4.5 3.5 15.5 9l-5 1.6L8.2 15.500z" />,
  hand: (
    <path d="M7 10V4.800a1.2 1.2 0 0 1 2.4 0V9M9.4 9V3.700a1.2 1.2 0 0 1 2.4 0V9m0-3.800a1.2 1.2 0 0 1 2.4 0V12c0 3-1.7 5-4.6 5-2.2 0-3.3-1-4.3-2.800L3.5 11c-.5-1 .8-1.9 1.7-1L7 11.8" />
  ),
  draw: (
    <path d="m4 16 .8-3.500L13.5 3.800a1.3 1.3 0 0 1 1.8 0l.9.9a1.3 1.3 0 0 1 0 1.800L7.5 15.200zM12 5.300l2.7 2.7" />
  ),
  erase: (
    <path d="m3.8 12.2 7.4-7.400a1.4 1.4 0 0 1 2 0l2.5 2.500a1.4 1.4 0 0 1 0 2L9.5 15.500H7zM8 8l4.5 4.500M9.5 15.500h6.5" />
  ),
  note: <path d="M4 4h12v8l-4 4H4zM16 12h-4v4" />,
  rect: <rect x="3.5" y="5" width="13" height="10" rx="1.5" />,
  ellipse: <ellipse cx="10" cy="10" rx="6.8" ry="5.5" />,
  diamond: <path d="M10 3.5 16.5 10 10 16.5 3.5 10z" />,
  arrow: <path d="M4 15.500C5.5 9 10 6 16 5.500M12.2 3.5 16 5.500l-2.5 3.7" />,
  text: <path d="M4.5 6V4.500h11V6M10 4.500v11M8 15.500h4" />,
  image: <path d="M3.5 5h13v10.500h-13zM3.5 13l3.7-3.700 3 3 2-2 4.3 3.700M12.8 7.800h.01" />,
  undo: <path d="M7 4 3.5 7.5 7 11M4 7.500h7.500a4.3 4.3 0 0 1 0 8.500H8" />,
  redo: <path d="M13 4l3.5 3.500L13 11M16 7.500H8.500a4.3 4.3 0 0 0 0 8.500H12" />,
  plus: <path d="M10 4v12M4 10h12" />,
  minus: <path d="M4 10h12" />,
  history: (
    <path d="M4.2 7.500A6.500 6.500 0 1 1 3.5 10.800M4 3.800v3.900h3.900M10 6.500V10l2.500 1.700" />
  ),
  play: <path d="M6.500 4.500v11l9-5.500z" />,
  pause: <path d="M7 4.500v11M13 4.500v11" />,
  trash: (
    <path d="M4 5.500h12M8 5.500V4h4v1.500M5.5 5.500l.8 10.500h7.400l.8-10.500M8.5 8.500v4.500M11.5 8.500v4.5" />
  ),
  copy: <path d="M7.5 7.500h8.500V16H7.500zM5 12.500H4V4h8.500v1" />,
  front: <path d="M4 16.500h12M10 13V4M6.5 7.5 10 4l3.5 3.5" />,
  back: <path d="M4 3.500h12M10 7v9M6.5 12.5 10 16l3.5-3.5" />,
  close: <path d="m5 5 10 10M15 5 5 15" />,
  more: <path d="M5 10h.01M10 10h.01M15 10h.01" strokeWidth="2.6" />,
  sun: (
    <path d="M10 7a3 3 0 1 0 0 6 3 3 0 0 0 0-6M10 2.500v1.500M10 16v1.500M2.5 10H4M16 10h1.500M4.7 4.700l1 1M14.3 14.300l1 1M15.3 4.700l-1 1M5.7 14.300l-1 1" />
  ),
  moon: <path d="M16 11.800A6.5 6.5 0 0 1 8.2 4 6.5 6.5 0 1 0 16 11.800z" />,
  alignLeft: <path d="M4 3.500v13M7 6h9v3H7zM7 11.500h5.500v3H7z" />,
  alignCenter: (
    <path d="M10 3.500V6M10 9v2.500M10 14.500v2M5.5 6h9v3h-9zM7.3 11.500h5.400v3H7.300z" />
  ),
  alignRight: <path d="M16 3.500v13M4 6h9v3H4zM7.5 11.500H13v3H7.500z" />,
  alignTop: <path d="M3.5 4h13M6 7v9h3V7zM11.5 7v5.500h3V7z" />,
  alignMiddle: (
    <path d="M3.5 10H6M9 10h2.500M14.5 10h2M6 5.500v9h3v-9zM11.5 7.300v5.400h3V7.300z" />
  ),
  alignBottom: <path d="M3.5 16h13M6 4v9h3V4zM11.5 7.500V13h3V7.500z" />,
  spreadX: <path d="M4 4v12M16 4v12M8.5 6.500h3v7h-3z" />,
  spreadY: <path d="M4 4h12M4 16h12M6.5 8.500v3h7v-3z" />,
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof PATHS;

export const TOOL_NAMES: Readonly<Record<Tool, string>> = {
  select: 'Select',
  hand: 'Pan',
  draw: 'Draw',
  erase: 'Erase',
  note: 'Note',
  rect: 'Rectangle',
  ellipse: 'Ellipse',
  diamond: 'Diamond',
  arrow: 'Arrow',
  text: 'Text',
};

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {PATHS[name]}
    </svg>
  );
}

/** Two summits inside one contour line: separate copies, one board. */
export function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
    >
      <path d="M3 12.500C3 7 7 4 11.5 4.500c4 .4 5 3.5 8.5 5.5 4.5 2.5 9 4 9 9.500S24.5 28 20 27.500c-4-.5-5-3.5-8.5-5.500C7 19.5 3 18 3 12.500z" />
      <ellipse cx="11" cy="12.5" rx="3.6" ry="3.3" />
      <ellipse cx="21" cy="19.5" rx="3.6" ry="3.3" />
    </svg>
  );
}
