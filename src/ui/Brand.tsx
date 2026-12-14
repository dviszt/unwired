import { WORDMARK_VIEWBOX, wordmarkInner, markInner } from './brand';

export function Wordmark({ main = 'var(--volt)', accent = 'var(--ultraviolet)', width = 108 }: { main?: string; accent?: string; width?: number }) {
  return <svg role="img" aria-label="UnWired" viewBox={WORDMARK_VIEWBOX} fill="none" strokeWidth={20} style={{ width, height: 'auto', display: 'block' }}
    dangerouslySetInnerHTML={{ __html: wordmarkInner(main, accent) }} />;
}
export function Mark({ main = 'var(--volt)', accent = 'var(--ultraviolet)', size = 32 }: { main?: string; accent?: string; size?: number }) {
  return <svg aria-hidden="true" viewBox="-4 -10 124 128" style={{ width: size, height: size, display: 'block' }} dangerouslySetInnerHTML={{ __html: markInner(main, accent) }} />;
}
