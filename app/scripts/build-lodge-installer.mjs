/**
 * Packages the Windows NSIS installer for Pathguide's Lodge ("Ложа Путеводителя").
 * Output: app/release/Pathguides-Lodge-Setup-<APP_VERSION>.exe
 */
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const appDir = resolve(import.meta.dirname, '..');
const lodgeDir = join(appDir, 'apps', 'lodge');
const stageDir = join(lodgeDir, '.pack-stage');
const releaseDir = join(appDir, 'release');

const versionFile = readFileSync(join(appDir, 'packages', 'core', 'src', 'version.ts'), 'utf8');
const versionMatch = /APP_VERSION\s*=\s*'([^']+)'/.exec(versionFile);
if (!versionMatch?.[1]) throw new Error('Failed to read APP_VERSION from packages/core/src/version.ts');
const APP_VERSION = versionMatch[1];

const electronPkg = JSON.parse(readFileSync(join(appDir, 'node_modules', 'electron', 'package.json'), 'utf8'));
const electronDist = join(appDir, 'node_modules', 'electron', 'dist');

const legalDir = [join(appDir, 'legal'), resolve(appDir, '..')].find((dir) => existsSync(join(dir, 'LICENSE')));
if (!legalDir) throw new Error('Missing legal package (LICENSE, NOTICE, LICENSES/) in app/legal or repository root');

const requiredPaths = [
  join(lodgeDir, 'out', 'main', 'index.js'),
  join(lodgeDir, 'out', 'preload', 'index.cjs'),
  join(lodgeDir, 'out', 'renderer', 'index.html'),
  join(lodgeDir, 'out', 'renderer', 'fonts', 'pathfinder-2e-actions.woff2'),
  join(lodgeDir, 'resources', 'icon.ico'),
  join(lodgeDir, 'resources', 'icon.png'),
  join(lodgeDir, 'build', 'installer.nsh'),
  join(appDir, 'data', 'library.db'),
  join(appDir, 'data', 'pathseeker-library.db'),
  join(appDir, 'packages', 'core', 'vendor', 'pf2e.mjs'),
  join(appDir, 'packages', 'core', 'vendor', 'pf2e-env.json'),
  join(appDir, 'packages', 'pdf', 'fonts'),
  join(legalDir, 'LICENSE'),
  join(legalDir, 'NOTICE'),
  join(legalDir, 'LICENSES'),
  electronDist,
];

for (const path of requiredPaths) {
  if (!existsSync(path)) throw new Error(`Missing required build input: ${path}`);
}

console.log(`[installer] Staging Pathguide's Lodge v${APP_VERSION} (Electron ${electronPkg.version})...`);
rmSync(stageDir, { recursive: true, force: true });
mkdirSync(stageDir, { recursive: true });

// Minimal self-contained package manifest (main bundle has zero external npm deps).
const stagePkg = {
  name: 'PathguidesLodge',
  productName: 'Ложа Путеводителя',
  version: APP_VERSION,
  description: 'Ложа Путеводителя — настольный помощник Ведущего Pathfinder 2e',
  author: "Pathguide's Lodge",
  type: 'module',
  main: './out/main/index.js',
};
writeFileSync(join(stageDir, 'package.json'), JSON.stringify(stagePkg, null, 2), 'utf8');

cpSync(join(lodgeDir, 'out'), join(stageDir, 'out'), { recursive: true });
cpSync(join(lodgeDir, 'resources'), join(stageDir, 'resources'), { recursive: true });

const toPosix = (p) => p.replace(/\\/g, '/');

const builderConfig = {
  appId: 'ru.loza.lodge',
  productName: 'Ложа Путеводителя',
  electronDist: toPosix(electronDist),
  electronVersion: electronPkg.version,
  directories: {
    app: toPosix(stageDir),
    output: toPosix(join(stageDir, 'dist')),
  },
  files: ['package.json', 'out/**/*', 'resources/**/*'],
  asar: true,
  npmRebuild: false,
  compression: 'maximum',
  extraResources: [
    { from: toPosix(join(appDir, 'data', 'library.db')), to: 'data/library.db' },
    { from: toPosix(join(appDir, 'data', 'pathseeker-library.db')), to: 'data/pathseeker-library.db' },
    { from: toPosix(join(appDir, 'packages', 'core', 'vendor', 'pf2e.mjs')), to: 'vendor/pf2e.mjs' },
    { from: toPosix(join(appDir, 'packages', 'core', 'vendor', 'pf2e-env.json')), to: 'vendor/pf2e-env.json' },
    { from: toPosix(join(appDir, 'packages', 'pdf', 'fonts')), to: 'pdf-fonts' },
    { from: toPosix(join(legalDir, 'LICENSE')), to: 'licenses/LICENSE' },
    { from: toPosix(join(legalDir, 'NOTICE')), to: 'licenses/NOTICE' },
    { from: toPosix(join(legalDir, 'LICENSES')), to: 'licenses/LICENSES' },
    { from: toPosix(join(lodgeDir, 'resources', 'icon.ico')), to: 'icon.ico' },
    { from: toPosix(join(lodgeDir, 'resources', 'icon.png')), to: 'icon.png' },
  ],
  win: {
    target: [{ target: 'nsis', arch: ['x64'] }],
    icon: toPosix(join(lodgeDir, 'resources', 'icon.ico')),
    executableName: 'PathguidesLodge',
    signAndEditExecutable: true,
  },
  nsis: {
    oneClick: false,
    perMachine: false,
    allowElevation: false,
    allowToChangeInstallationDirectory: true,
    guid: 'e7b4c9a2-5f13-4d86-9a0b-3c8e2d1f7a64',
    shortcutName: 'Ложа Путеводителя',
    uninstallDisplayName: 'Ложа Путеводителя',
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    installerLanguages: ['ru_RU'],
    language: '1049',
    unicode: true,
    displayLanguageSelector: false,
    deleteAppDataOnUninstall: false,
    artifactName: 'Pathguides-Lodge-Setup-${version}.exe',
    installerIcon: toPosix(join(lodgeDir, 'resources', 'icon.ico')),
    uninstallerIcon: toPosix(join(lodgeDir, 'resources', 'icon.ico')),
    include: toPosix(join(lodgeDir, 'build', 'installer.nsh')),
  },
};

const configFile = join(stageDir, 'builder-config.json');
writeFileSync(configFile, JSON.stringify(builderConfig, null, 2), 'utf8');

const builderCli = join(appDir, 'node_modules', 'electron-builder', 'cli.js');
const result = spawnSync(process.execPath, [builderCli, '--win', 'nsis', '--x64', '--config', configFile], {
  cwd: appDir,
  stdio: 'inherit',
  env: {
    ...process.env,
    CSC_IDENTITY_AUTO_DISCOVERY: 'false',
  },
});

if (result.status !== 0) {
  throw new Error(`electron-builder failed with exit code ${result.status}`);
}

const builtExeName = `Pathguides-Lodge-Setup-${APP_VERSION}.exe`;
const builtExe = join(stageDir, 'dist', builtExeName);
if (!existsSync(builtExe)) {
  throw new Error(`Expected installer not found: ${builtExe}`);
}

mkdirSync(releaseDir, { recursive: true });
for (const entry of readdirSync(releaseDir)) {
  if (/^Pathguides-Lodge-Setup-.*\.exe$/i.test(entry) && entry !== builtExeName) {
    rmSync(join(releaseDir, entry), { force: true });
  }
}

const finalExe = join(releaseDir, builtExeName);
rmSync(finalExe, { force: true });
renameSync(builtExe, finalExe);
const mb = (statSync(finalExe).size / (1024 * 1024)).toFixed(2);
rmSync(stageDir, { recursive: true, force: true });
console.log(`[installer] READY: ${finalExe} (${mb} MB)`);
