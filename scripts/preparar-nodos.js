const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

/**
 * Inicializa las carpetas locales, las configuraciones de los 3 nodos (rs0)
 * y un archivo keyFile aleatorio local (todo dentro de ./mongo-rs/, ignorado por Git).
 * Utiliza los puertos 27027 (Primario), 27028 (Secundario) y 27029 (Árbitro) para
 * evitar conflictos con un eventual servicio MongoDB standalone en 27017.
 */
function preparar() {
  const rootDir = path.resolve(__dirname, '..');
  const rsDir = path.join(rootDir, 'mongo-rs');
  const keyFilePath = path.join(rsDir, 'keyFile');

  const nodos = [
    { nombre: 'n1', rol: 'Primario', port: 27027 },
    { nombre: 'n2', rol: 'Secundario', port: 27028 },
    { nombre: 'n3', rol: 'Árbitro', port: 27029 }
  ];

  fs.mkdirSync(rsDir, { recursive: true });

  if (!fs.existsSync(keyFilePath)) {
    const keyContent = crypto.randomBytes(756).toString('base64');
    fs.writeFileSync(keyFilePath, keyContent + '\n', { encoding: 'utf8', mode: 0o400 });
    console.log(`[OK] keyFile local generado en: ${keyFilePath}`);
  } else {
    console.log(`[OK] keyFile local existente reutilizado: ${keyFilePath}`);
  }

  try {
    fs.chmodSync(keyFilePath, 0o400);
  } catch (_) {
    // En Windows los permisos POSIX no aplican igual que en Linux/macOS
  }

  const keyFileForward = keyFilePath.replace(/\\/g, '/');

  for (const n of nodos) {
    const nodeDir = path.join(rsDir, n.nombre);
    const dataDir = path.join(nodeDir, 'data');
    const logPath = path.join(nodeDir, 'mongod.log').replace(/\\/g, '/');
    const confPath = path.join(rsDir, `${n.nombre}.conf`);

    fs.mkdirSync(dataDir, { recursive: true });

    const yaml = `# Configuración generada localmente para Nodo ${n.nombre} (${n.rol} - Puerto ${n.port})
storage:
  dbPath: ${dataDir.replace(/\\/g, '/')}

systemLog:
  destination: file
  logAppend: true
  path: ${logPath}

net:
  port: ${n.port}
  bindIp: 127.0.0.1

replication:
  replSetName: "rs0"

security:
  authorization: "enabled"
  keyFile: "${keyFileForward}"
`;
    fs.writeFileSync(confPath, yaml, 'utf8');
    console.log(`[OK] Configuración lista (${n.rol} :${n.port}): ${confPath}`);
  }

  console.log('\nEntorno local del Replica Set preparado en ./mongo-rs/ (excluido de Git).');
}

preparar();
