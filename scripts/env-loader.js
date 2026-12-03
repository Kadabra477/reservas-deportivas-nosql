const fs = require('fs');
const path = require('path');

/**
 * Carga variables desde el archivo .env en la raíz del proyecto (si existe)
 * sin requerir dependencias externas y sin sobrescribir variables del sistema.
 */
function cargarEnvLocal() {
  const envPath = path.resolve(__dirname, '..', '.env');
  if (!fs.existsSync(envPath)) return;

  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    const val = line.slice(eqIndex + 1).trim().replace(/^["']|["']$/g, '');
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

/**
 * Obtiene la URI de conexión al Replica Set autenticado con el usuario de aplicación.
 */
function obtenerMongoUri() {
  cargarEnvLocal();
  const uri = process.env.MONGO_URI;
  if (!uri) {
    throw new Error(
      'No se encontró MONGO_URI. Creá un archivo .env a partir de .env.example o exportá MONGO_URI con las credenciales del usuario de aplicación.'
    );
  }
  return uri;
}

module.exports = { cargarEnvLocal, obtenerMongoUri };
