import {
  type Alignment,
  COLORS,
  type Editor,
  type Fill,
  FONT_SIZES,
  type FontSize,
  isBox,
  isWritable,
  THEMES,
  type ThemeName,
  type Weight,
} from '@driftless/board';
import { Icon, type IconName } from './icons.tsx';
import { useEditor } from './use-editor.ts';

const SIZES: readonly (readonly [FontSize, string])[] = [
  ['small', 'S'],
  ['medium', 'M'],
  ['large', 'L'],
  ['huge', 'XL'],
];

const ALIGNMENTS: readonly (readonly [Alignment, IconName, string])[] = [
  ['left', 'alignLeft', 'Align left edges'],
  ['center', 'alignCenter', 'Align centers'],
  ['right', 'alignRight', 'Align right edges'],
  ['top', 'alignTop', 'Align top edges'],
  ['middle', 'alignMiddle', 'Align middles'],
  ['bottom', 'alignBottom', 'Align bottom edges'],
];

/** The value that every item shares, or null if they differ. */
function shared<T>(values: readonly T[]): T | null {
  const [first] = values;
  return first !== undefined && values.every((value) => value === first) ? first : null;
}

/** What applies to the current tool or selection, folded into a string so it can be compared. */
function describe(editor: Editor): string {
  const { tool, style } = editor;
  const shapes = editor.selected();
  if (shapes.length === 0) {
    if (tool === 'select' || tool === 'hand' || tool === 'erase') return '';
    const isBox = tool === 'rect' || tool === 'ellipse' || tool === 'diamond';
    return JSON.stringify({
      ...style,
      hasColor: true,
      hasLine: isBox || tool === 'draw' || tool === 'arrow',
      hasFill: isBox,
      hasText: isBox || tool === 'text' || tool === 'note',
      count: 0,
      movable: 0,
    });
  }
  const boxes = shapes.filter(isBox);
  const written = shapes.filter(isWritable).filter(({ kind, text }) => kind !== 'arrow' || text);
  const fonts = written.map(({ font }) => {
    return SIZES.find(([name]) => FONT_SIZES[name] === font)?.[0] ?? '';
  });
  const filled = boxes.filter(({ kind }) => kind !== 'text' && kind !== 'note');
  const lined = shapes.filter(({ kind }) => !['text', 'note', 'image'].includes(kind));
  const inked = shapes.filter(({ kind }) => kind !== 'image');
  return JSON.stringify({
    color: shared(inked.map(({ color }) => color)),
    hasColor: inked.length > 0,
    fill: shared(filled.map((shape) => shape.fill)),
    weight: shared(lined.map(({ weight }) => weight)),
    font: shared(fonts),
    hasLine: lined.length > 0,
    hasFill: filled.length > 0,
    hasText: written.length > 0,
    count: shapes.length,
    movable: shapes.filter(({ kind }) => kind !== 'arrow').length,
  });
}

interface Description {
  readonly color: string | null;
  readonly fill: Fill | null;
  readonly weight: Weight | null;
  readonly font: FontSize | null;
  readonly hasColor: boolean;
  readonly hasLine: boolean;
  readonly hasFill: boolean;
  readonly hasText: boolean;
  readonly count: number;
  readonly movable: number;
}

export function StylePanel({ editor, theme }: { editor: Editor; theme: ThemeName }) {
  const description = useEditor(editor, describe);
  if (!description) return null;
  const now = JSON.parse(description) as Description;
  const { swatches } = THEMES[theme];
  return (
    <section className="style-panel" aria-label="Style">
      {now.hasColor && (
        <div className="row swatches">
          {COLORS.map((color) => (
            <button
              key={color}
              type="button"
              aria-label={color}
              aria-pressed={now.color === color}
              className="swatch"
              style={{ '--ink': swatches[color].ink, '--tint': swatches[color].tint }}
              onClick={() => editor.setStyle({ color })}
            />
          ))}
        </div>
      )}
      {now.hasLine && (
        <div className="row segmented">
          {(['thin', 'medium', 'thick'] as const).map((weight, i) => (
            <button
              key={weight}
              type="button"
              aria-label={`${weight} line`}
              aria-pressed={now.weight === weight}
              onClick={() => editor.setStyle({ weight })}
            >
              <span className="line-sample" style={{ height: [1.5, 3, 5.5][i] }} />
            </button>
          ))}
        </div>
      )}
      {now.hasFill && (
        <div className="row segmented">
          {(['none', 'tint'] as const).map((fill) => (
            <button
              key={fill}
              type="button"
              aria-pressed={now.fill === fill}
              onClick={() => editor.setStyle({ fill })}
            >
              {fill === 'none' ? 'Hollow' : 'Filled'}
            </button>
          ))}
        </div>
      )}
      {now.hasText && (
        <div className="row segmented">
          {SIZES.map(([font, label]) => (
            <button
              key={font}
              type="button"
              aria-label={`${label}, ${font} text`}
              aria-pressed={now.font === font}
              onClick={() => editor.setStyle({ font })}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {now.movable > 1 && (
        <div className="row icons">
          {ALIGNMENTS.map(([to, icon, label]) => (
            <button
              key={to}
              type="button"
              aria-label={label}
              title={label}
              onClick={() => editor.align(to)}
            >
              <Icon name={icon} size={18} />
            </button>
          ))}
          {now.movable > 2 && (
            <>
              <button
                type="button"
                aria-label="Space evenly across"
                title="Space evenly across"
                onClick={() => editor.distribute('x')}
              >
                <Icon name="spreadX" size={18} />
              </button>
              <button
                type="button"
                aria-label="Space evenly down"
                title="Space evenly down"
                onClick={() => editor.distribute('y')}
              >
                <Icon name="spreadY" size={18} />
              </button>
            </>
          )}
        </div>
      )}
      {now.count > 0 && (
        <div className="row icons">
          <button
            type="button"
            aria-label="Bring to front"
            title="Bring to front"
            onClick={() => editor.restack('front')}
          >
            <Icon name="front" size={18} />
          </button>
          <button
            type="button"
            aria-label="Send to back"
            title="Send to back"
            onClick={() => editor.restack('back')}
          >
            <Icon name="back" size={18} />
          </button>
          <button
            type="button"
            aria-label="Duplicate"
            title="Duplicate"
            onClick={() => editor.duplicate()}
          >
            <Icon name="copy" size={18} />
          </button>
          <button
            type="button"
            aria-label="Delete"
            title="Delete"
            onClick={() => editor.removeSelected()}
          >
            <Icon name="trash" size={18} />
          </button>
        </div>
      )}
    </section>
  );
}
