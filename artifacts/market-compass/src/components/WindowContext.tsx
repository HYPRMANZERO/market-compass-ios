import { useEffect, useRef, useState } from 'react';
import ScreenContext from './ScreenContext';

export default function WindowContext({ disabled, remaining, append }: {
  disabled: boolean;
  remaining: number;
  append: (text: string) => void;
}) {
  const [name, setName] = useState('');
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState('');
  const requestId = useRef(0);
  const blocked = useRef(disabled);
  blocked.current = disabled;
  useEffect(() => () => { requestId.current++; }, []);
  useEffect(() => {
    if (disabled) { requestId.current++; setName(''); setPending(false); }
  }, [disabled]);

  async function choose() {
    if (disabled || pending) return;
    const id = ++requestId.current;
    setPending(true);
    setNotice('');
    setName('');
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      try {
        if (id !== requestId.current || blocked.current) return;
        const label = stream.getVideoTracks()[0]?.label.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 120);
        if (label) setName(label);
        else setNotice('Your browser did not supply a display name.');
      } finally {
        for (const track of stream.getTracks()) track.stop();
      }
    } catch {
      if (id === requestId.current) setNotice('Window selection closed.');
    } finally {
      if (id === requestId.current) setPending(false);
    }
  }

  if (typeof navigator.mediaDevices?.getDisplayMedia !== 'function') return null;
  const text = 'Window: ' + name;
  return <div className="mb-2 hidden flex-wrap items-center gap-2 text-xs md:flex" aria-label="Optional window context">
    <button type="button" className="min-h-11 underline" disabled={pending || disabled} onClick={choose}>Choose window name</button>
    <span className="text-muted-foreground">Only the selected display name is used. No screenshot, audio or ongoing capture.</span>
    {notice && <span role="status">{notice}</span>}
    {name && <>
      <span>{name}</span>
      <button type="button" className="min-h-11 underline" disabled={disabled || text.length > remaining}
        onClick={() => { if (!blocked.current && text.length <= remaining) append(text); setName(''); }}>Add name to draft</button>
      <button type="button" className="min-h-11 underline" onClick={() => setName('')}>Discard</button>
    </>}
    <ScreenContext disabled={disabled} remaining={remaining} append={append}/>
  </div>;
}
