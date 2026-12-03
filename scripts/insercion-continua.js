const { MongoClient } = require('mongodb');
const { obtenerMongoUri } = require('./env-loader');

/**
 * Prueba de Alta Disponibilidad y Failover Automático (Sección 7)
 * Inserta registros de forma continua contra el Replica Set completo (rs0)
 * autenticado con el usuario de aplicación (nunca admin).
 *
 * Uso:
 *   node scripts/insercion-continua.js
 */
async function run() {
  const uri = obtenerMongoUri();
  const client = new MongoClient(uri, {
    serverSelectionTimeoutMS: 5000
  });

  try {
    await client.connect();
    console.log('====================================================================');
    console.log(' Conectado al Replica Set (rs0) como usuario de aplicación.');
    console.log(' Colección destino: reservas_deportivas.logs_failover');
    console.log(' Detené el nodo primario (puerto 27027) durante la ejecución para probar el failover.');
    console.log('====================================================================\n');

    const db = client.db('reservas_deportivas');
    const collection = db.collection('logs_failover');

    // Consultamos periódicamente qué nodo atiende como primario
    for (let i = 1; i <= 45; i++) {
      const timestamp = new Date();
      try {
        await collection.insertOne({
          intento: i,
          fecha: timestamp,
          estado: 'OK'
        });

        let nodoPrimario = 'desconocido';
        try {
          const hello = await db.command({ hello: 1 });
          nodoPrimario = hello.primary || hello.me || 'desconocido';
        } catch (_) {
          // Si falla lectura de metadata, la escritura ya fue confirmada
        }

        console.log(
          `[ÉXITO] Intento #${String(i).padStart(2, '0')} insertado a las ${timestamp.toLocaleTimeString()} | Primario actual: ${nodoPrimario}`
        );
      } catch (error) {
        console.log(
          `[ELECCIÓN EN CURSO / REINTENTO] Intento #${String(i).padStart(2, '0')} (${timestamp.toLocaleTimeString()}): ${error.message}`
        );
      }

      await new Promise(resolve => setTimeout(resolve, 1000));
    }
  } finally {
    await client.close();
    console.log('\nConexión cerrada correctamente.');
  }
}

run().catch(err => {
  console.error('Error fatal en prueba de failover:', err.message);
  process.exit(1);
});
