import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'app.lodge.pathseeker',
  appName: 'Путеискатель',
  webDir: 'dist',
  server: {
    // Экраны приложения отдаются с http://localhost: только так встроенный браузер Android
    // разрешает обычное (нешифрованное) соединение с ноутбуком в локальной сети.
    androidScheme: 'http',
    cleartext: true,
  },
  android: {
    allowMixedContent: true,
    backgroundColor: '#0d1310',
  },
  plugins: {
    // Светлые значки на тёмных системных полосах (часы сверху, кнопки снизу).
    SystemBars: { style: 'DARK' },
    // База правил не секретная: шифрование модуля SQLite выключено. С ним модуль при запуске берёт
    // ключ из хранилища Android, и если ключ и зашифрованные настройки разошлись (переустановка,
    // восстановление из резервной копии), модуль не запускается вовсе: «CapacitorSQLitePlugin: null».
    CapacitorSQLite: { androidIsEncryption: false },
  },
};

export default config;
