// Minimal, safe Markdown renderer for chat messages: headings, bold /
// italic / strikethrough, inline code, fenced code blocks, links, lists
// (nested by indent), blockquotes, tables, rules and task checkboxes.
// Renders React elements only — no dangerouslySetInnerHTML — and only
// http(s) links become anchors.

import type { ReactNode } from "react";

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const out: ReactNode[] = [];
  // Token order matters: code first, then links, then emphasis.
  const pattern =
    /(`[^`\n]+`)|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|(\*\*[^*\n]+\*\*)|(__[^_\n]+__)|(\*[^*\n]+\*)|(_[^_\n]+_)|(~~[^~\n]+~~)/g;
  let last = 0;
  let i = 0;
  let m: RegExpExecArray | null;
  while ((m = pattern.exec(text)) !== null) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const key = `${keyPrefix}-${i++}`;
    if (m[1]) {
      out.push(
        <code
          key={key}
          className="font-mono2 rounded bg-black/15 px-1 py-px text-[0.85em] dark:bg-white/15"
        >
          {m[1].slice(1, -1)}
        </code>,
      );
    } else if (m[2] && m[3]) {
      out.push(
        <a
          key={key}
          href={m[3]}
          target="_blank"
          rel="noreferrer"
          className="font-medium underline decoration-dotted underline-offset-2"
          onClick={(e) => e.stopPropagation()}
        >
          {m[2]}
        </a>,
      );
    } else if (m[4] || m[5]) {
      const inner = (m[4] ?? m[5] ?? "").slice(2, -2);
      out.push(<strong key={key}>{renderInline(inner, key)}</strong>);
    } else if (m[6] || m[7]) {
      const inner = (m[6] ?? m[7] ?? "").slice(1, -1);
      out.push(<em key={key}>{renderInline(inner, key)}</em>);
    } else if (m[8]) {
      out.push(<s key={key}>{renderInline(m[8].slice(2, -2), key)}</s>);
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

interface ListItem {
  indent: number;
  ordered: boolean;
  text: string;
  task: boolean | null;
}

function renderList(items: ListItem[], keyPrefix: string): ReactNode {
  // Group by indent level into nested lists.
  const build = (start: number, indent: number): { node: ReactNode; next: number } => {
    const first = items[start];
    const ordered = first?.ordered ?? false;
    const lis: ReactNode[] = [];
    let i = start;
    while (i < items.length) {
      const item = items[i];
      if (!item || item.indent < indent) break;
      if (item.indent > indent) {
        const sub = build(i, item.indent);
        lis.push(
          <li key={`${keyPrefix}-sub-${i}`} className="list-none">
            {sub.node}
          </li>,
        );
        i = sub.next;
        continue;
      }
      lis.push(
        <li key={`${keyPrefix}-${i}`} className="leading-relaxed">
          {item.task !== null && (
            <span aria-hidden className="mr-1.5">
              {item.task ? "☑" : "☐"}
            </span>
          )}
          {renderInline(item.text, `${keyPrefix}-${i}`)}
        </li>,
      );
      i += 1;
    }
    const cls = ordered ? "list-decimal" : "list-disc";
    const node = ordered ? (
      <ol className={`${cls} my-1.5 space-y-0.5 pl-5`}>{lis}</ol>
    ) : (
      <ul className={`${cls} my-1.5 space-y-0.5 pl-5`}>{lis}</ul>
    );
    return { node, next: i };
  };
  return build(0, items[0]?.indent ?? 0).node;
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());
}

export function Markdown({ text }: { text: string }) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;
  let key = 0;
  const nextKey = () => `md-${key++}`;

  while (i < lines.length) {
    const line = lines[i] ?? "";
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block
    const fence = trimmed.match(/^```(\w*)\s*$/);
    if (fence) {
      const code: string[] = [];
      i += 1;
      while (i < lines.length && !(lines[i] ?? "").trim().startsWith("```")) {
        code.push(lines[i] ?? "");
        i += 1;
      }
      i += 1; // closing fence
      blocks.push(
        <pre
          key={nextKey()}
          className="font-mono2 my-2 overflow-x-auto rounded-xl bg-black/20 p-3 text-[13px] leading-relaxed dark:bg-black/40"
        >
          <code>{code.join("\n")}</code>
        </pre>,
      );
      continue;
    }

    // Heading
    const heading = trimmed.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      const level = (heading[1] ?? "#").length;
      const content = renderInline(heading[2] ?? "", nextKey());
      const cls =
        level === 1
          ? "font-display mt-3 mb-1.5 text-lg font-extrabold"
          : level === 2
            ? "font-display mt-3 mb-1 text-base font-bold"
            : "font-display mt-2.5 mb-1 text-[15px] font-bold";
      blocks.push(
        level <= 2 ? (
          <h3 key={nextKey()} className={cls}>
            {content}
          </h3>
        ) : (
          <h4 key={nextKey()} className={cls}>
            {content}
          </h4>
        ),
      );
      i += 1;
      continue;
    }

    // Rule
    if (/^([-*_])(\s*\1){2,}$/.test(trimmed)) {
      blocks.push(<hr key={nextKey()} className="my-3 border-current opacity-25" />);
      i += 1;
      continue;
    }

    // Table: header row + separator row
    if (
      trimmed.includes("|") &&
      i + 1 < lines.length &&
      /^\|?[\s:|-]+\|?$/.test((lines[i + 1] ?? "").trim()) &&
      (lines[i + 1] ?? "").includes("-")
    ) {
      const header = splitTableRow(trimmed);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && (lines[i] ?? "").trim().includes("|")) {
        rows.push(splitTableRow(lines[i] ?? ""));
        i += 1;
      }
      blocks.push(
        <div key={nextKey()} className="my-2 overflow-x-auto rounded-xl border border-current/20">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr>
                {header.map((cell, ci) => (
                  <th
                    key={ci}
                    className="border-b border-current/20 bg-black/10 px-2.5 py-1.5 font-semibold dark:bg-white/10"
                  >
                    {renderInline(cell, `th-${ci}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, ri) => (
                <tr key={ri}>
                  {header.map((_, ci) => (
                    <td key={ci} className="border-b border-current/10 px-2.5 py-1.5 align-top">
                      {renderInline(row[ci] ?? "", `td-${ri}-${ci}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    // Blockquote
    if (trimmed.startsWith(">")) {
      const quote: string[] = [];
      while (i < lines.length && (lines[i] ?? "").trim().startsWith(">")) {
        quote.push((lines[i] ?? "").trim().replace(/^>\s?/, ""));
        i += 1;
      }
      blocks.push(
        <blockquote
          key={nextKey()}
          className="my-2 border-l-[3px] border-current/40 pl-3 opacity-90"
        >
          <Markdown text={quote.join("\n")} />
        </blockquote>,
      );
      continue;
    }

    // List
    if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
      const items: ListItem[] = [];
      while (i < lines.length) {
        const m = (lines[i] ?? "").match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
        if (!m) break;
        let text = m[3] ?? "";
        let task: boolean | null = null;
        const taskMatch = text.match(/^\[([ xX])\]\s+(.*)$/);
        if (taskMatch) {
          task = (taskMatch[1] ?? " ").toLowerCase() === "x";
          text = taskMatch[2] ?? "";
        }
        items.push({
          indent: Math.floor((m[1] ?? "").length / 2),
          ordered: /\d/.test(m[2] ?? ""),
          text,
          task,
        });
        i += 1;
      }
      blocks.push(<div key={nextKey()}>{renderList(items, nextKey())}</div>);
      continue;
    }

    // Paragraph: gather until blank line or block start
    const para: string[] = [trimmed];
    i += 1;
    while (i < lines.length) {
      const next = lines[i] ?? "";
      const t = next.trim();
      if (
        !t ||
        /^#{1,6}\s/.test(t) ||
        t.startsWith("```") ||
        t.startsWith(">") ||
        /^\s*([-*+]|\d+[.)])\s+/.test(next) ||
        /^([-*_])(\s*\1){2,}$/.test(t)
      ) {
        break;
      }
      para.push(t);
      i += 1;
    }
    blocks.push(
      <p key={nextKey()} className="my-1.5 leading-relaxed first:mt-0 last:mb-0">
        {para.flatMap((part, pi) => [
          ...(pi > 0 ? [<br key={`br-${pi}`} />] : []),
          ...renderInline(part, `p-${pi}`),
        ])}
      </p>,
    );
  }

  return <div className="text-[15px]">{blocks}</div>;
}
