import { networkInterfaces } from 'node:os';

/** Виртуальные сети (VPN, виртуальные машины): телефон через них до ноутбука не дотянется. */
const VIRTUAL_ADAPTER = /tun|tap|vpn|wireguard|\bwg\d*|zerotier|tailscale|vethernet|virtualbox|vmware|hyper-v|docker|loopback/i;

/**
 * Адреса ноутбука в локальной сети, самые вероятные — первыми.
 * Телефон пробует их по очереди, поэтому порядок влияет только на скорость подключения.
 */
export function localAddresses(): string[] {
  const real: string[] = [];
  const virtual: string[] = [];
  for (const [name, list] of Object.entries(networkInterfaces())) {
    for (const item of list ?? []) {
      if (item.family !== 'IPv4' || item.internal) continue;
      if (item.address.startsWith('169.254.')) continue; // адрес «сети нет»
      (VIRTUAL_ADAPTER.test(name) ? virtual : real).push(item.address);
    }
  }
  // Если настоящих сетей не нашлось, показываем хоть что-то: вдруг адаптер назван необычно.
  const found = real.length > 0 ? real : virtual;
  return [...new Set(found)].sort((a, b) => rank(a) - rank(b));
}

function rank(address: string): number {
  if (address.startsWith('192.168.')) return 0; // домашний роутер, точка доступа телефона
  if (address.startsWith('10.')) return 1;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(address)) return 2;
  return 3;
}
