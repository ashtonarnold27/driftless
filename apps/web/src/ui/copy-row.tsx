import { useRef, useState } from 'react';

/** Text that is there to be sent to somebody. */
export function CopyRow({
  label,
  value,
  action,
}: {
  label: string;
  value: string;
  action: string;
}) {
  const [copied, setCopied] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(value);
    } catch {
      // Not allowed, or missing because the page came over plain HTTP. The text is there to copy.
      field.current?.select();
    }
  };
  return (
    <div className="copy-row">
      <input
        ref={field}
        readOnly
        value={value}
        aria-label={label}
        onFocus={(event) => event.target.select()}
      />
      <button type="button" className="primary" onClick={copy}>
        {copied === value ? 'Copied' : action}
      </button>
    </div>
  );
}
