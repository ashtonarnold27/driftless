import { type ReactNode, useEffect, useRef } from 'react';
import { Icon } from './icons.tsx';

/** The browser's own dialog, which already handles focus, Escape and the backdrop. */
export function Dialog({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    // Without this the first thing marked in every dialog would be the button that closes it.
    heading.current?.focus();
    return () => node?.close();
  }, []);
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the browser closes a dialog on Escape
    <dialog
      ref={dialog}
      aria-label={title}
      onClose={onClose}
      onClick={(event) => event.target === dialog.current && onClose()}
    >
      <div className="dialog-body">
        <header>
          <h2 ref={heading} tabIndex={-1}>
            {title}
          </h2>
          <button type="button" className="quiet" aria-label="Close" onClick={onClose}>
            <Icon name="close" size={18} />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
