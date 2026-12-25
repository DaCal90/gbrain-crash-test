// Made-up pages whose text proves itself: a page's body depends only on the seed, its name, its revision and its size, so the
// judge can write it again and see one changed character.

/** A small seeded generator (sfc32): the same seed gives the same numbers on every machine. */
export function rng(seed: string): () => number {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) { h = Math.imul(h ^ seed.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  const next = () => { h = Math.imul(h ^ (h >>> 16), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); return (h ^= h >>> 16) >>> 0; };
  let a = next(), b = next(), c = next(), d = next();
  return () => {
    const t = (((a + b) | 0) + d) | 0; d = (d + 1) | 0;
    a = b ^ (b >>> 9); b = (c + (c << 3)) | 0; c = (c << 21) | (c >>> 11); c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  };
}
export const pick = <T>(r: () => number, from: readonly T[]): T => from[Math.floor(r() * from.length)]!;
/** The same things in seeded order. */
export const shuffled = <T>(r: () => number, from: readonly T[]): T[] => from.map(one => ({ one, at: r() })).sort((a, b) => a.at - b.at).map(({ one }) => one);
export const between = (r: () => number, low: number, high: number): number => low + Math.floor(r() * (high - low + 1));

/** A word only this revision of this page has. Consonants only: no search engine stems it, splits it or takes it for a stop word. */
export function marker(seed: string, slug: string, rev: number): string {
  const r = rng(`marker/${seed}/${slug}/${rev}`);
  return Array.from({ length: 14 }, () => pick(r, [...'bcdfghjklmnpqrtvwxz'])).join('');
}

const PLAIN = ['The harbor meeting moved to Thursday.', 'Alice signed for the new pump.', 'Nobody has the key to the north shed.', 'The budget line is closed until March.',
  'Bob prefers the short route.', 'Ask the baker before noon.', 'The old plan stays in the drawer.', 'Two boats are enough for the summer.'];
const SCRIPTS = ['港の会議は木曜日に移りました。', '新しいポンプは届いた。', 'تأجل الاجتماع إلى يوم الخميس.', 'Собрание перенесли на четверг.', 'המפגש עבר ליום חמישי.', 'बैठक गुरुवार को होगी।',
  '회의는 목요일로 옮겨졌습니다.', 'Cafe\u0301 and café are the same place.', 'Straße, øre, źródło, İyi ışık.', '🚢 → 🏠 👩‍👩‍👧 done ✅'];

/** A Markdown note as people and agents write it. */
export const note = (title: string, text: string): string => `---\ntitle: ${JSON.stringify(title)}\ntype: note\n---\n${text}\n`;

/** One line a person might want remembered; the marker says which. */
export const line = (seed: string, name: string, rev: number): string => `${pick(rng(`line/${seed}/${name}/${rev}`), PLAIN).slice(0, -1)}, marker ${marker(seed, name, rev)}.`;

/** The whole body. `size` is a floor in characters; big pages repeat sentences in seeded order. */
export function body(seed: string, slug: string, rev: number, size = 200): string {
  const r = rng(`body/${seed}/${slug}/${rev}`), out = [`Revision ${rev}. Marker ${marker(seed, slug, rev)}.`, ''];
  let length = out[0]!.length;
  while (length < size) {
    const line = Array.from({ length: between(r, 1, 4) }, () => pick(r, r() < 0.3 ? SCRIPTS : PLAIN)).join(' ');
    out.push(line, ''); length += line.length + 2;
  }
  return out.join('\n').trimEnd();
}

const hidden = new Set<string>();
/** The address of a Postgres server may hold a password: neither goes into a journal, report or message (a password of three letters or less can't be told from other words). */
export function hide(address: string): void {
  const { href, password } = new URL(address); for (const secret of [address, href, password, decodeURIComponent(password)]) if (secret.length > 3) hidden.add(secret);
}
export function withoutAddresses(text: string): string {
  for (const secret of [...hidden].sort((a, b) => b.length - a.length)) text = text.replaceAll(secret, '...');
  return text.replace(/postgres(?:ql)?:\/\/[^\s"`\\]+/g, 'postgres://...');
}
/** What a program said, for a person to read: the first characters, or the last when `length` is negative. What it said is compared as it came. */
export function cut(text: string, length: number): string {
  const clean = withoutAddresses(text).replace(/\s+/g, ' ').trim(); return length < 0 ? clean.slice(length) : clean.slice(0, length);
}
/** The line of an error among everything a command printed. Cleaned first: a password may look like the start of one. */
export function errorLine(text: string): string {
  const clean = withoutAddresses(text), line = clean.match(/\bError\b[^\n]*/)?.[0]; return line ? cut(line, 300) : cut(clean, -200);
}
/** A page may be named after its file without the accents: caf\u00e9 becomes cafe. */
export const withoutAccents = (name: string): string => name.normalize('NFKD').replace(/\p{M}/gu, '');
