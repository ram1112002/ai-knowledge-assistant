/**
 * Minimal, safe markdown rendering for assistant answers.
 *
 * The model is asked for light markdown (short bullet lists, occasional bold).
 * Rather than pull in a markdown library and an HTML sanitiser, this walks the
 * text and builds React elements — so nothing the model emits can become raw
 * HTML, and there is no dangerouslySetInnerHTML anywhere in the app.
 */

function renderInline(text: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  // **bold**, *italic*, _italic_, `code`
  const pattern = /(\*\*[^*]+\*\*|\*[^*\n]+\*|_[^_\n]+_|`[^`\n]+`)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let i = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) nodes.push(text.slice(lastIndex, match.index));
    const token = match[0];
    const key = `${keyPrefix}-i${i++}`;

    if (token.startsWith("**")) {
      nodes.push(<strong key={key}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith("`")) {
      nodes.push(
        <code key={key} className="rounded bg-ink-100 px-1 py-0.5 font-mono text-[0.9em] dark:bg-ink-800">
          {token.slice(1, -1)}
        </code>,
      );
    } else {
      nodes.push(<em key={key}>{token.slice(1, -1)}</em>);
    }
    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < text.length) nodes.push(text.slice(lastIndex));
  return nodes;
}

export function AnswerBody({ text, className = "" }: { text: string; className?: string }) {
  const lines = text.split("\n");
  const blocks: React.ReactNode[] = [];

  let paragraph: string[] = [];
  let listItems: string[] = [];
  let key = 0;

  const flushParagraph = () => {
    if (paragraph.length === 0) return;
    const joined = paragraph.join(" ");
    blocks.push(<p key={`p${key++}`}>{renderInline(joined, `p${key}`)}</p>);
    paragraph = [];
  };

  const flushList = () => {
    if (listItems.length === 0) return;
    blocks.push(
      <ul key={`ul${key++}`}>
        {listItems.map((item, i) => (
          <li key={i}>{renderInline(item, `l${key}-${i}`)}</li>
        ))}
      </ul>,
    );
    listItems = [];
  };

  for (const line of lines) {
    const trimmed = line.trim();

    if (!trimmed) {
      flushList();
      flushParagraph();
      continue;
    }

    const bullet = /^(?:[-*•]|\d+[.)])\s+(.*)$/.exec(trimmed);
    if (bullet) {
      flushParagraph();
      listItems.push(bullet[1]!);
      continue;
    }

    flushList();
    paragraph.push(trimmed);
  }

  flushList();
  flushParagraph();

  return <div className={`answer text-sm leading-relaxed ${className}`}>{blocks}</div>;
}
