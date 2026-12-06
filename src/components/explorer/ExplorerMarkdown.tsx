import { Fragment } from 'react';
import {
  parseMarkdownBlocks,
  type MarkdownInlinePart,
} from '../../core/explorerUtils';

function renderInlineParts(parts: MarkdownInlinePart[]) {
  return parts.map((part, idx) => {
    switch (part.type) {
      case 'code':
        return <code key={idx}>{part.text}</code>;
      case 'bold':
        return <strong key={idx}>{part.text}</strong>;
      case 'italic':
        return <em key={idx}>{part.text}</em>;
      case 'link':
        return (
          <a
            key={idx}
            href={part.href}
            target="_blank"
            rel="noopener noreferrer"
          >
            {part.text}
          </a>
        );
      case 'text':
      default:
        return <Fragment key={idx}>{part.text}</Fragment>;
    }
  });
}

export function ExplorerMarkdown({ content }: { content: string }) {
  const blocks = parseMarkdownBlocks(content);
  if (blocks.length === 0) {
    return <p className="ghx-muted-text">File kosong.</p>;
  }

  return (
    <div className="ghx-markdown-preview allow-text-select">
      {blocks.map((block, idx) => {
        if (block.type === 'h1') {
          return <h1 key={idx}>{renderInlineParts(block.parts)}</h1>;
        }
        if (block.type === 'h2') {
          return <h2 key={idx}>{renderInlineParts(block.parts)}</h2>;
        }
        if (block.type === 'h3') {
          return <h3 key={idx}>{renderInlineParts(block.parts)}</h3>;
        }
        if (block.type === 'code') {
          return (
            <pre key={idx}>
              <code>{block.content}</code>
            </pre>
          );
        }
        if (block.type === 'ul') {
          return (
            <ul key={idx}>
              {block.items.map((itemParts, itemIdx) => (
                <li key={itemIdx}>{renderInlineParts(itemParts)}</li>
              ))}
            </ul>
          );
        }
        return <p key={idx}>{renderInlineParts(block.parts)}</p>;
      })}
    </div>
  );
}
