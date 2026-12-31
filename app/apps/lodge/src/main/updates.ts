import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { APP_VERSION } from '@lodge/core';
import type { DiagnosticLog } from '@lodge/sync';
import type { UpdateManualStatus, UpdateReleaseInfo, UpdateState } from '../shared/types';

export const GITHUB_REPO = '0z0nka/pathguide-pathseeker';
export const RELEASES_API_URL = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;
export const RELEASES_PAGE_URL = `https://github.com/${GITHUB_REPO}/releases/latest`;
const REPO_URL_PREFIX = `https://github.com/${GITHUB_REPO}`;
const REQUEST_TIMEOUT_MS = 6000;
const MAX_NOTES_LENGTH = 1800;

interface UpdatePrefs {
  autoCheckUpdates: boolean;
  dismissedUpdateVersion: string | null;
}

const DEFAULT_PREFS: UpdatePrefs = {
  autoCheckUpdates: true,
  dismissedUpdateVersion: null,
};

/** Разбирает строгую версию вида `0.6.1` или `v0.6.1`. Предрелизы и суффиксы отклоняются. */
export function parseVersion(raw: string): [number, number, number] | null {
  const match = /^[vV]?(\d+)\.(\d+)\.(\d+)$/.exec(raw.trim());
  if (!match) return null;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (!Number.isSafeInteger(major) || !Number.isSafeInteger(minor) || !Number.isSafeInteger(patch)) return null;
  return [major, minor, patch];
}

/** Сравнивает две версии: >0 если `a` новее `b`, 0 если равны, <0 если старше. */
export function compareVersions(a: string, b: string): number {
  const va = parseVersion(a);
  const vb = parseVersion(b);
  if (!va || !vb) return 0;
  for (let i = 0; i < 3; i++) {
    if (va[i]! !== vb[i]!) return va[i]! - vb[i]!;
  }
  return 0;
}

/** Разрешает открывать только страницу самого репозитория проекта на GitHub. */
export function safeReleaseUrl(raw: unknown): string {
  if (typeof raw !== 'string') return RELEASES_PAGE_URL;
  const trimmed = raw.trim();
  if (trimmed === REPO_URL_PREFIX || trimmed.startsWith(`${REPO_URL_PREFIX}/`)) return trimmed;
  return RELEASES_PAGE_URL;
}

/** Приводит текст описания релиза к аккуратному плоскому виду без лишней длины. */
export function cleanReleaseNotes(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const normalized = raw.replace(/\r\n?/g, '\n').trim();
  if (normalized.length <= MAX_NOTES_LENGTH) return normalized;
  return `${normalized.slice(0, MAX_NOTES_LENGTH - 1).trimEnd()}…`;
}

function loadPrefs(file: string): UpdatePrefs {
  try {
    if (!existsSync(file)) return { ...DEFAULT_PREFS };
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<UpdatePrefs>;
    return {
      autoCheckUpdates: parsed.autoCheckUpdates !== false,
      dismissedUpdateVersion: typeof parsed.dismissedUpdateVersion === 'string' && parseVersion(parsed.dismissedUpdateVersion) ? parsed.dismissedUpdateVersion : null,
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

function savePrefs(file: string, prefs: UpdatePrefs): void {
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(prefs, null, 2), 'utf8');
  } catch {
    // Настройки обновлений не критичны — сбой записи не мешает работе программы.
  }
}

export interface UpdateCheckerOptions {
  prefsFile: string;
  currentVersion?: string;
  apiUrl?: string;
  fetcher?: typeof fetch;
  log?: DiagnosticLog;
  onChange?: (state: UpdateState) => void;
}

/**
 * Тихая проверка свежих выпусков «Ложи» на GitHub.
 * При отсутствии интернета, пустом списке релизов или любой ошибке остаётся полностью бесшумной.
 */
export class UpdateChecker {
  private readonly prefsFile: string;
  private readonly currentVersion: string;
  private readonly apiUrl: string;
  private readonly fetcher: typeof fetch;
  private readonly log?: DiagnosticLog;
  private readonly onChange?: (state: UpdateState) => void;

  private prefs: UpdatePrefs;
  private checking = false;
  private checkedAt: number | null = null;
  private available: UpdateReleaseInfo | null = null;
  private dismissed = false;
  private manualStatus: UpdateManualStatus = 'idle';
  private inflight: Promise<UpdateState> | null = null;

  constructor(options: UpdateCheckerOptions) {
    this.prefsFile = options.prefsFile;
    this.currentVersion = options.currentVersion ?? APP_VERSION;
    this.apiUrl = options.apiUrl ?? (process.env['LODGE_UPDATE_URL'] || RELEASES_API_URL);
    this.fetcher = options.fetcher ?? fetch;
    this.log = options.log;
    this.onChange = options.onChange;
    this.prefs = loadPrefs(this.prefsFile);
  }

  getState(): UpdateState {
    return {
      currentVersion: this.currentVersion,
      autoCheck: this.prefs.autoCheckUpdates,
      checking: this.checking,
      checkedAt: this.checkedAt,
      available: this.available ? { ...this.available } : null,
      dismissed: this.dismissed,
      manualStatus: this.manualStatus,
    };
  }

  downloadUrl(): string {
    return safeReleaseUrl(this.available?.url);
  }

  setAutoCheck(enabled: boolean): UpdateState {
    this.prefs = { ...this.prefs, autoCheckUpdates: Boolean(enabled) };
    savePrefs(this.prefsFile, this.prefs);
    return this.emit();
  }

  dismiss(version: string): UpdateState {
    const clean = parseVersion(version) ? version.trim().replace(/^[vV]/, '') : null;
    if (!clean) return this.getState();
    this.prefs = { ...this.prefs, dismissedUpdateVersion: clean };
    savePrefs(this.prefsFile, this.prefs);
    if (this.available?.version === clean) this.dismissed = true;
    return this.emit();
  }

  async check(mode: 'auto' | 'manual'): Promise<UpdateState> {
    if (mode === 'auto' && !this.prefs.autoCheckUpdates) return this.getState();
    if (this.inflight) return this.inflight;

    this.checking = true;
    this.emit();

    const task = this.runCheck(mode).finally(() => {
      this.checking = false;
      this.inflight = null;
      this.emit();
    });
    this.inflight = task;
    return task;
  }

  private async runCheck(mode: 'auto' | 'manual'): Promise<UpdateState> {
    try {
      const response = await this.fetcher(this.apiUrl, {
        method: 'GET',
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': `Pathguides-Lodge/${this.currentVersion}`,
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      this.checkedAt = Date.now();

      if (response.status === 404) {
        this.available = null;
        this.dismissed = false;
        this.manualStatus = mode === 'manual' ? 'no-releases' : 'idle';
        this.log?.add('info', 'Проверка обновлений: опубликованных выпусков пока нет');
        return this.getState();
      }

      if (!response.ok) {
        this.manualStatus = mode === 'manual' ? 'offline' : 'idle';
        this.log?.add('info', `Проверка обновлений пропущена: ответ сервера ${response.status}`);
        return this.getState();
      }

      const data = (await response.json()) as Record<string, unknown>;
      const tagRaw = typeof data['tag_name'] === 'string' ? data['tag_name'] : '';
      const parsed = parseVersion(tagRaw);
      const isPrerelease = data['draft'] === true || data['prerelease'] === true;

      if (!parsed || isPrerelease) {
        this.available = null;
        this.dismissed = false;
        this.manualStatus = mode === 'manual' ? 'up-to-date' : 'idle';
        return this.getState();
      }

      const latestVersion = parsed.join('.');
      if (compareVersions(latestVersion, this.currentVersion) > 0) {
        const titleRaw = typeof data['name'] === 'string' ? data['name'].trim() : '';
        this.available = {
          version: latestVersion,
          title: titleRaw || `Ложа Путеводителя ${latestVersion}`,
          notes: cleanReleaseNotes(data['body']),
          url: safeReleaseUrl(data['html_url']),
          publishedAt: typeof data['published_at'] === 'string' ? data['published_at'] : null,
        };
        this.dismissed = this.prefs.dismissedUpdateVersion === latestVersion;
        if (mode === 'manual') this.manualStatus = 'available';
        this.log?.add('info', `Найдено обновление: версия ${latestVersion}`);
      } else {
        this.available = null;
        this.dismissed = false;
        this.manualStatus = mode === 'manual' ? 'up-to-date' : 'idle';
        this.log?.add('info', `Проверка обновлений: установлена актуальная версия ${this.currentVersion}`);
      }
    } catch {
      this.checkedAt = Date.now();
      this.manualStatus = mode === 'manual' ? 'offline' : 'idle';
      this.log?.add('info', 'Проверка обновлений пропущена: нет связи с GitHub');
    }
    return this.getState();
  }

  private emit(): UpdateState {
    const state = this.getState();
    this.onChange?.(state);
    return state;
  }
}
