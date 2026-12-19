import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { apiUrl, siteConfig } from './site-config';

export type ReleaseChannel = 'alpha' | 'beta' | 'stable';
export type ProductKind = 'game' | 'launcher';

export interface LocalizedText {
  ru: string;
  en: string;
}

export interface RuntimeDescriptor {
  id: string;
  name: string;
  runtimeFamily: string;
  majorMinor: string;
  version: string;
  rid: string;
  releaseTag?: string;
  fileName?: string;
  archiveFormat?: string;
  downloadUrl: string;
  sha256: string;
  sizeBytes: number;
  installArgs: string[];
  detection: {
    command: string;
    args: string[];
    expectedPrefix: string;
  };
  placeholder?: boolean;
}

export interface PackDescriptor {
  id?: string;
  rid?: string;
  releaseTag: string;
  fileName: string;
  url: string;
  size: number;
  sha256: string;
  entryPoint?: string | null;
}

export interface InstallerDescriptor {
  fileName: string;
  url: string;
  sha256: string;
  sizeBytes: number;
  placeholder: boolean;
}

export interface ReleaseDescriptor {
  product: ProductKind;
  version: string;
  tag: string;
  channel: ReleaseChannel;
  published: boolean;
  publishedAtUtc: string;
  requiredRuntimeId: string | null;
  minLauncherVersion?: string | null;
  mandatory?: boolean;
  title: LocalizedText;
  summary: LocalizedText;
  binPack?: PackDescriptor;
  assetPacks?: PackDescriptor[];
  assetIndex?: PackDescriptor | null;
  artifacts: PackDescriptor[];
  installer?: InstallerDescriptor | null;
  changelogs: {
    ru: { url: string; markdown: string };
    en: { url: string; markdown: string };
  };
}

export interface DevlogEntry {
  appId: string;
  version: string;
  tag: string;
  channel: ReleaseChannel;
  publishedAtUtc: string;
  title: LocalizedText;
  ru: { url: string; markdown: string };
  en: { url: string; markdown: string };
}

const CONTENT_DIR = path.resolve(process.cwd(), 'content');

function readJson<T>(filePath: string): T {
  return JSON.parse(readFileSync(filePath, 'utf8')) as T;
}

function parseVersion(raw: string): { segments: number[]; preRelease: string | null } | null {
  let clean = raw.trim().replace(/^v/i, '');
  const plusIdx = clean.indexOf('+');
  if (plusIdx >= 0) clean = clean.slice(0, plusIdx);
  if (!clean) return null;

  const dashIdx = clean.indexOf('-');
  const corePart = dashIdx >= 0 ? clean.slice(0, dashIdx) : clean;
  const prePart = dashIdx >= 0 ? clean.slice(dashIdx + 1).trim() : '';
  const parts = corePart.split('.').filter(Boolean);
  if (parts.length === 0) return null;

  const segments: number[] = [];
  for (const p of parts) {
    if (!/^\d+$/.test(p)) return null;
    segments.push(Number.parseInt(p, 10));
  }
  return { segments, preRelease: prePart || null };
}

function getPreReleaseRank(token: string): number {
  const n = (token || '').trim().toLowerCase();
  if (n.startsWith('rc')) return 400;
  if (n.startsWith('beta') || n === 'b') return 300;
  if (n.startsWith('alpha') || n === 'a') return 200;
  if (n.startsWith('dev') || n.startsWith('snapshot') || n.startsWith('nightly') || n.startsWith('canary')) return 100;
  return 150;
}

function tokenizePreRelease(pre: string): string[] {
  const tokens: string[] = [];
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

function compareVersions(left: string, right: string): number {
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

  const lt = tokenizePreRelease(lv.preRelease!);
  const rt = tokenizePreRelease(rv.preRelease!);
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

function sortReleasesDesc(a: ReleaseDescriptor, b: ReleaseDescriptor): number {
  const verCmp = compareVersions(b.version || b.tag, a.version || a.tag);
  if (verCmp !== 0) {
    return verCmp;
  }
  const diff = Date.parse(b.publishedAtUtc) - Date.parse(a.publishedAtUtc);
  return Number.isFinite(diff) ? diff : 0;
}

function normalizePack(
  raw: Partial<PackDescriptor> & { fileName: string; sha256: string; sizeBytes?: number },
  defaultTag: string,
  releasesDownloadBase: string
): PackDescriptor {
  const releaseTag = raw.releaseTag || defaultTag;
  const base = releasesDownloadBase.replace(/\/$/, '');
  return {
    id: raw.id,
    rid: raw.rid,
    releaseTag,
    fileName: raw.fileName,
    url: raw.url || `${base}/${releaseTag}/${raw.fileName}`,
    size: Number(raw.size ?? raw.sizeBytes ?? 0),
    sha256: raw.sha256,
    entryPoint: raw.entryPoint ?? null,
  };
}

export function getRuntimes(): RuntimeDescriptor[] {
  const dir = path.join(CONTENT_DIR, 'runtimes');
  const launcherBase = siteConfig.launcherReleasesDownloadBase.replace(/\/$/, '');
  return readdirSync(dir)
    .filter((file: string) => file.endsWith('.json'))
    .sort()
    .map((file: string) => {
      const raw = readJson<Partial<RuntimeDescriptor> & { id: string }>(path.join(dir, file));
      const downloadUrl =
        raw.downloadUrl ||
        (raw.releaseTag && raw.fileName ? `${launcherBase}/${raw.releaseTag}/${raw.fileName}` : '');
      return {
        ...(raw as RuntimeDescriptor),
        downloadUrl,
      };
    });
}

export function getReleases(product: ProductKind): ReleaseDescriptor[] {
  const dir = path.join(CONTENT_DIR, 'releases', product);

  return readdirSync(dir)
    .filter((file: string) => file.endsWith('.json'))
    .map((file: string) => {
      const raw = readJson<{
        version: string;
        tag: string;
        channel: ReleaseChannel;
        published?: boolean;
        publishedAtUtc: string;
        requiredRuntimeId?: string | null;
        minLauncherVersion?: string | null;
        mandatory?: boolean;
        title: LocalizedText;
        summary: LocalizedText;
        binPack?: Partial<PackDescriptor> & { fileName: string; sha256: string };
        assetPacks?: Array<Partial<PackDescriptor> & { fileName: string; sha256: string }>;
        assetIndex?: (Partial<PackDescriptor> & { fileName: string; sha256: string }) | null;
        artifacts?: Array<
          Partial<PackDescriptor> & { fileName: string; sha256: string; sizeBytes?: number }
        >;
        installer?: {
          fileName: string;
          url?: string;
          sha256: string;
          sizeBytes?: number;
          size?: number;
          releaseTag?: string;
          placeholder?: boolean;
        } | null;
      }>(path.join(dir, file));

      const ruMd = readFileSync(path.join(dir, `${raw.tag}.ru.md`), 'utf8');
      const enMd = readFileSync(path.join(dir, `${raw.tag}.en.md`), 'utf8');

      const downloadBase =
        product === 'game'
          ? siteConfig.gameReleasesDownloadBase
          : siteConfig.launcherReleasesDownloadBase;

      const binPack = raw.binPack ? normalizePack(raw.binPack, raw.tag, downloadBase) : undefined;
      const assetPacks = raw.assetPacks
        ? raw.assetPacks.map((p) => normalizePack(p, raw.tag, downloadBase))
        : undefined;
      const assetIndex = raw.assetIndex ? normalizePack(raw.assetIndex, raw.tag, downloadBase) : null;

      const artifacts: PackDescriptor[] = raw.artifacts
        ? raw.artifacts.map((a) => normalizePack(a, raw.tag, downloadBase))
        : [
            ...(binPack ? [binPack] : []),
            ...(assetPacks ?? []),
            ...(assetIndex ? [assetIndex] : []),
          ];

      const base = downloadBase.replace(/\/$/, '');
      const installer: InstallerDescriptor | null = raw.installer
        ? {
            fileName: raw.installer.fileName,
            url: raw.installer.url || `${base}/${raw.installer.releaseTag || raw.tag}/${raw.installer.fileName}`,
            sha256: raw.installer.sha256,
            sizeBytes: Number(raw.installer.sizeBytes ?? raw.installer.size ?? 0),
            placeholder: Boolean(raw.installer.placeholder ?? !raw.published),
          }
        : null;

      return {
        product,
        version: raw.version,
        tag: raw.tag,
        channel: raw.channel,
        published: Boolean(raw.published),
        publishedAtUtc: raw.publishedAtUtc,
        requiredRuntimeId: raw.requiredRuntimeId ?? null,
        minLauncherVersion: raw.minLauncherVersion ?? null,
        mandatory: Boolean(raw.mandatory),
        title: raw.title,
        summary: raw.summary,
        binPack,
        assetPacks,
        assetIndex,
        artifacts,
        installer,
        changelogs: {
          ru: {
            url: apiUrl(`changelogs/${product}/${raw.tag}.ru.md`),
            markdown: ruMd,
          },
          en: {
            url: apiUrl(`changelogs/${product}/${raw.tag}.en.md`),
            markdown: enMd,
          },
        },
      };
    })
    .sort(sortReleasesDesc);
}

export function getDevlogs(appId?: string): DevlogEntry[] {
  const ruRoot = path.join(CONTENT_DIR, 'devlogs', 'ru');
  const enRoot = path.join(CONTENT_DIR, 'devlogs', 'en');
  let appDirs: string[] = [];
  try {
    appDirs = readdirSync(ruRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && (!appId || entry.name === appId))
      .map((entry) => entry.name)
      .sort();
  } catch {
    return [];
  }

  const items: DevlogEntry[] = [];
  for (const app of appDirs) {
    const ruAppDir = path.join(ruRoot, app);
    const enAppDir = path.join(enRoot, app);
    const mdFiles = readdirSync(ruAppDir)
      .filter((file: string) => file.endsWith('.md'))
      .sort();

    for (const file of mdFiles) {
      const tag = file.slice(0, -3);
      const version = tag.replace(/^v/i, '');
      const ruMd = readFileSync(path.join(ruAppDir, file), 'utf8');
      const enMd = readFileSync(path.join(enAppDir, file), 'utf8');
      const dateMatch = ruMd.match(/\*\*Дата:\*\*\s*(\d{4}-\d{2}-\d{2})/);
      const publishedAtUtc = dateMatch ? `${dateMatch[1]}T00:00:00Z` : '2026-12-19T00:00:00Z';
      const ruHeading = ruMd.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? tag;
      const enHeading = enMd.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? tag;
      const lower = tag.toLowerCase();
      const channel: ReleaseChannel = lower.includes('-alpha')
        ? 'alpha'
        : lower.includes('-beta') || /-rc(?:\d|[.\-+]|$)/.test(lower)
          ? 'beta'
          : 'stable';

      items.push({
        appId: app,
        version,
        tag,
        channel,
        publishedAtUtc,
        title: { ru: ruHeading, en: enHeading },
        ru: { url: apiUrl(`devlogs/ru/${app}/${file}`), markdown: ruMd },
        en: { url: apiUrl(`devlogs/en/${app}/${file}`), markdown: enMd },
      });
    }
  }

  return items.sort((a, b) => {
    const diff = Date.parse(b.publishedAtUtc) - Date.parse(a.publishedAtUtc);
    if (Number.isFinite(diff) && diff !== 0) return diff;
    return compareVersions(b.version || b.tag, a.version || a.tag);
  });
}

export function formatDateUtc(isoDate: string): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) {
    return isoDate;
  }
  return date.toISOString().slice(0, 10);
}
