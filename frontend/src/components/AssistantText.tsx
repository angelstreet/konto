import { Fragment } from 'react';

const bold = (text: string) => text.split(/\*\*(.+?)\*\*/g).map((part, i) => (i % 2 ? <strong key={i}>{part}</strong> : <Fragment key={i}>{part}</Fragment>));

/**
 * The model's answer: paragraphs, lists and bold, nothing else. No links and no
 * images, so text hidden in a document cannot make the answer send data out.
 */
export default function AssistantText({ text }: { text: string }) {
  const blocks: { list: boolean; lines: string[] }[] = [];
  let open = false;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) { open = false; continue; }
    const item = /^[-*•]\s+(.*)/.exec(line);
    const last = blocks[blocks.length - 1];
    if (open && last.list === !!item) last.lines.push(item ? item[1] : line);
    else blocks.push({ list: !!item, lines: [item ? item[1] : line] });
    open = true;
  }
  return (
    <div className="space-y-3 text-sm leading-relaxed break-words">
      {blocks.map((b, i) => (b.list
        ? <ul key={i} className="list-disc pl-5 space-y-1">{b.lines.map((l, j) => <li key={j}>{bold(l)}</li>)}</ul>
        : <p key={i}>{b.lines.map((l, j) => <Fragment key={j}>{j > 0 && <br />}{bold(l)}</Fragment>)}</p>))}
    </div>
  );
}
