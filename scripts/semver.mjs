function parseVersion(raw) {
  if (typeof raw !== 'string') return null;
  let clean = raw.trim().replace(/^v/i, '');
  const plusIdx = clean.indexOf('+');
  if (plusIdx >= 0) clean = clean.slice(0, plusIdx);
  if (!clean) return null;

  const dashIdx = clean.indexOf('-');
  const corePart = dashIdx >= 0 ? clean.slice(0, dashIdx) : clean;
  const prePart = dashIdx >= 0 ? clean.slice(dashIdx + 1).trim() : '';
  const parts = corePart.split('.').filter(Boolean);
  if (parts.length === 0) return null;

  const segments = [];
  for (const p of parts) {
    if (!/^\d+$/.test(p)) return null;
    segments.push(Number.parseInt(p, 10));
  }
  return { segments, preRelease: prePart || null };
}

function getPreReleaseRank(token) {
  const n = (token || '').trim().toLowerCase();
  if (n.startsWith('rc')) return 400;
  if (n.startsWith('beta') || n === 'b') return 300;
  if (n.startsWith('alpha') || n === 'a') return 200;
  if (n.startsWith('dev') || n.startsWith('snapshot') || n.startsWith('nightly') || n.startsWith('canary')) {
    return 100;
  }
  return 150;
}

function tokenizePreRelease(pre) {
  const tokens = [];
  let i = 0;
  while (i < pre.length) {
    const ch = pre[i];
    if (ch === '.' || ch === '-' || ch === '_' || /\s/.test(ch)) {
      i += 1;
      continue;
    }
    const isDigit = ch >= '0' && ch <= '9';
    const start = i;
    while (i < pre.length) {
      const c = pre[i];
      const cDigit = c >= '0' && c <= '9';
      if (c === '.' || c === '-' || c === '_' || /\s/.test(c) || cDigit !== isDigit) break;
      i += 1;
    }
    tokens.push(pre.slice(start, i));
  }
  return tokens;
}

export function compareVersions(left, right) {
  const lv = parseVersion(left);
  const rv = parseVersion(right);
  if (!lv && !rv) return 0;
  if (!lv) return -1;
  if (!rv) return 1;

  const maxSeg = Math.max(lv.segments.length, rv.segments.length);
  for (let i = 0; i < maxSeg; i += 1) {
    const a = i < lv.segments.length ? lv.segments[i] : 0;
    const b = i < rv.segments.length ? rv.segments[i] : 0;
    if (a !== b) return a - b;
  }

  const lStable = !lv.preRelease;
  const rStable = !rv.preRelease;
  if (lStable && rStable) return 0;
  if (lStable) return 1;
  if (rStable) return -1;

  const lt = tokenizePreRelease(lv.preRelease);
  const rt = tokenizePreRelease(rv.preRelease);
  const lRank = getPreReleaseRank(lt[0]);
  const rRank = getPreReleaseRank(rt[0]);
  if (lRank !== rRank) return lRank - rRank;

  const start = lRank !== 150 ? 1 : 0;
  const maxTok = Math.max(lt.length, rt.length);
  for (let i = start; i < maxTok; i += 1) {
    if (i >= lt.length) return -1;
    if (i >= rt.length) return 1;
    const a = lt[i];
    const b = rt[i];
    if (/^\d+$/.test(a) && /^\d+$/.test(b)) {
      const diff = Number.parseInt(a, 10) - Number.parseInt(b, 10);
      if (diff !== 0) return diff;
    } else {
      const cmp = a.toLowerCase().localeCompare(b.toLowerCase(), 'en');
      if (cmp !== 0) return cmp;
    }
  }
  return 0;
}

export function sortReleasesDesc(a, b) {
  const verCmp = compareVersions(b.version || b.tag, a.version || a.tag);
  if (verCmp !== 0) return verCmp;
  const timeDiff = Date.parse(b.publishedAtUtc) - Date.parse(a.publishedAtUtc);
  return Number.isFinite(timeDiff) ? timeDiff : 0;
}

export function sortChangelogFeedDesc(a, b) {
  const timeDiff = Date.parse(b.publishedAtUtc) - Date.parse(a.publishedAtUtc);
  if (Number.isFinite(timeDiff) && timeDiff !== 0) return timeDiff;
  return compareVersions(b.version || b.tag, a.version || a.tag);
}
