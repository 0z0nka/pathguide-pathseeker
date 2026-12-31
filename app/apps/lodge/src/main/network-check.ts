import { execFile } from 'node:child_process';
import { networkInterfaces } from 'node:os';
import type { NetworkHint, NetworkReport } from '../shared/types';
import { localAddresses } from './network';

/** Виртуальные сети, через которые телефон до ноутбука не дотянется (как в network.ts). */
const VPN = /tun|tap|vpn|wireguard|\bwg\d*|zerotier|tailscale|happ/i;

interface ProfileRow {
  InterfaceAlias?: string;
  Name?: string;
  NetworkCategory?: number | string;
}

/** Категория сети Windows: 0 — общедоступная, 1 — частная, 2 — доменная. */
function category(value: unknown): 'public' | 'private' | 'domain' | null {
  if (value === 0 || value === 'Public') return 'public';
  if (value === 1 || value === 'Private') return 'private';
  if (value === 2 || value === 'DomainAuthenticated') return 'domain';
  return null;
}

/** Профили сетей Windows (частная / общедоступная). Только чтение; без PowerShell — пустой список. */
function readProfiles(): Promise<ProfileRow[]> {
  return new Promise((resolvePromise) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', 'Get-NetConnectionProfile | Select-Object InterfaceAlias,Name,NetworkCategory | ConvertTo-Json -Compress'],
      { timeout: 8000, windowsHide: true },
      (error, stdout) => {
        if (error) return resolvePromise([]);
        try {
          const parsed = JSON.parse(String(stdout).trim() || '[]') as ProfileRow | ProfileRow[];
          resolvePromise(Array.isArray(parsed) ? parsed : [parsed]);
        } catch {
          resolvePromise([]);
        }
      },
    );
  });
}

/**
 * Подсказки по сети: Ложа проверяет, что телефоны смогут до неё дотянуться,
 * и говорит, что переключить. Проверяется то, что видно с ноутбука: есть ли сеть, не мешает ли VPN,
 * не отмечена ли сеть в Windows как общедоступная (тогда Windows может не пускать телефоны).
 */
export class NetworkCheck {
  private report: NetworkReport = { checkedAt: 0, hints: [] };
  private running: Promise<void> | null = null;

  get last(): NetworkReport {
    return this.report;
  }

  run(port: number, serverError: string | null): Promise<void> {
    return (this.running ??= this.check(port, serverError).finally(() => (this.running = null)));
  }

  private async check(port: number, serverError: string | null): Promise<void> {
    const hints: NetworkHint[] = [];
    const hosts = localAddresses();
    if (serverError) hints.push({ level: 'bad', text: serverError, fix: 'Закрой другие копии Ложи и запусти её заново.' });
    if (hosts.length === 0) {
      hints.push({ level: 'bad', text: 'Ноутбук не подключён к сети.', fix: 'Подключись к Wi-Fi или к точке доступа телефона — к той же сети, что и телефоны игроков.' });
    } else {
      hints.push({ level: 'ok', text: `Адрес ноутбука в сети: ${hosts.map((host) => `${host}:${port}`).join(', ')}.`, fix: null });
    }

    const vpn = Object.entries(networkInterfaces())
      .filter(([name, list]) => VPN.test(name) && (list ?? []).some((item) => item.family === 'IPv4' && !item.internal))
      .map(([name]) => name);
    if (vpn.length) {
      hints.push({ level: 'warn', text: `Включён VPN (${vpn.join(', ')}).`, fix: 'Если телефоны не подключаются, выключи VPN на время игры: он может уводить связь мимо локальной сети.' });
    }

    const profiles = await readProfiles();
    const real = profiles.filter((row) => !VPN.test(String(row.InterfaceAlias ?? '')));
    const publicNets = real.filter((row) => category(row.NetworkCategory) === 'public');
    if (publicNets.length) {
      const names = publicNets.map((row) => `«${row.Name ?? row.InterfaceAlias ?? '?'}»`).join(', ');
      hints.push({
        level: 'warn',
        text: `Сеть ${names} отмечена в Windows как общедоступная — Windows может не пускать к Ложе телефоны.`,
        fix: 'Параметры Windows → Сеть и Интернет → Wi-Fi → эта сеть → тип профиля «Частная». Или при первом запуске Ложи разреши доступ в окне брандмауэра.',
      });
    } else if (real.some((row) => category(row.NetworkCategory) === 'private' || category(row.NetworkCategory) === 'domain')) {
      hints.push({ level: 'ok', text: 'Сеть отмечена в Windows как частная — телефоны пускаются.', fix: null });
    }

    if (hosts.length) {
      hints.push({
        level: 'info',
        text: `Проверка с телефона: открой в браузере телефона адрес http://${hosts[0]}:${port} — должна появиться надпись «Ложа на связи».`,
        fix: 'Не открывается — телефон и ноутбук в разных сетях, или ноутбук не пускает: см. подсказки выше.',
      });
    }
    this.report = { checkedAt: Date.now(), hints };
  }
}
