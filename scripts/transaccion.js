const { MongoClient } = require('mongodb');
const { obtenerMongoUri } = require('./env-loader');

/**
 * Transacción ACID Multi-Documento (Sección 8)
 * Dominio: Sistema de Reservas de Complejos Deportivos (reservas_deportivas)
 *
 * Proceso crítico:
 *   1. Insertar la nueva reserva en "reservas" usando { session }.
 *   2. Incrementar atómicamente "cantidadReservas" (+1) en "canchas" usando { session }.
 *   3. Verificar reglas de negocio consistentes dentro de la sesión:
 *      - La cancha debe existir y estar habilitada (activa === true).
 *      - No debe existir otra reserva confirmada/pendiente para esa cancha, fecha y hora.
 *   Si todo se cumple -> commitTransaction().
 *   Si se viola una regla -> abortTransaction() y la base queda 100% intacta.
 *
 * IMPORTANTE: Ejecutar con los 3 nodos del Replica Set funcionando.
 */
async function imprimirEstado(db, etiqueta, canchaId, reservaId) {
  const cancha = await db.collection('canchas').findOne(
    { _id: canchaId },
    { projection: { _id: 1, nombre: 1, activa: 1, cantidadReservas: 1 } }
  );
  const reserva = await db.collection('reservas').findOne(
    { _id: reservaId },
    { projection: { _id: 1, usuarioId: 1, canchaId: 1, fecha: 1, horario: 1, estado: 1 } }
  );

  console.log(`\n[ESTADO ${etiqueta}]`);
  console.log('  Cancha :', JSON.stringify(cancha));
  console.log('  Reserva:', JSON.stringify(reserva));
}

async function ejecutarReservaTransaccional(client, db, datos) {
  const { reservaId, usuarioId, canchaId, complejoId, fecha, inicio, fin, precio } = datos;
  const session = client.startSession();

  try {
    session.startTransaction({
      readConcern: { level: 'snapshot' },
      writeConcern: { w: 'majority' }
    });

    const canchasCol = db.collection('canchas');
    const complejosCol = db.collection('complejos');
    const reservasCol = db.collection('reservas');

    console.log(`\n-> Transacción iniciada para "${reservaId}" en cancha "${canchaId}" (${fecha} ${inicio}-${fin})...`);

    // Paso 1: Obtener datos básicos de cancha y complejo dentro de la sesión
    const cancha = await canchasCol.findOne({ _id: canchaId }, { session });
    if (!cancha) {
      throw new Error(`La cancha "${canchaId}" no existe.`);
    }
    const complejo = await complejosCol.findOne({ _id: complejoId }, { session });

    // Paso 2: Verificar solapamiento antes de insertar la nueva reserva (dentro de la sesión)
    const conflicto = await reservasCol.findOne(
      {
        _id: { $ne: reservaId },
        canchaId,
        fecha,
        'horario.inicio': inicio,
        estado: { $in: ['CONFIRMADA', 'PENDIENTE'] }
      },
      { session }
    );

    // Paso 3: Insertar la reserva en "reservas" DENTRO de la sesión
    const nuevaReserva = {
      _id: reservaId,
      usuarioId,
      canchaId,
      complejoId,
      fecha,
      horario: { inicio, fin },
      cancha: {
        nombre: cancha.nombre,
        deporte: cancha.deporte,
        tipo: cancha.tipo
      },
      complejo: {
        nombre: complejo ? complejo.nombre : 'Complejo Asociado'
      },
      precio,
      estado: 'CONFIRMADA',
      fechaCreacion: new Date().toISOString()
    };

    await reservasCol.insertOne(nuevaReserva, { session });
    console.log('   [PASO 1 OK] Reserva insertada temporalmente dentro de la sesión.');

    // Paso 4: Incrementar cantidadReservas en "canchas" DENTRO de la sesión
    await canchasCol.updateOne(
      { _id: canchaId },
      { $inc: { cantidadReservas: 1 } },
      { session }
    );
    console.log('   [PASO 2 OK] Contador cantidadReservas incrementado temporalmente dentro de la sesión.');

    // Paso 5: Validar reglas de negocio críticas después de registrar las escrituras en sesión
    // (si falla aquí, MongoDB debe revertir tanto la reserva insertada como el $inc de cancha)
    if (!cancha.activa) {
      throw new Error(
        `Regla de negocio violada: la cancha "${canchaId}" está INACTIVA (${cancha.observacionMantenimiento || 'en mantenimiento'}).`
      );
    }

    if (conflicto) {
      throw new Error(
        `Regla de negocio violada: horario ocupado (${fecha} ${inicio}) por la reserva "${conflicto._id}".`
      );
    }

    // Confirmación atómica de todas las operaciones
    await session.commitTransaction();
    console.log('   [COMMIT OK] Transacción confirmada con éxito (commitTransaction).');
  } catch (error) {
    await session.abortTransaction();
    console.log(`   [ROLLBACK OK] Error detectado -> ${error.message}`);
    console.log('   [ROLLBACK OK] Se ejecutó abortTransaction(): la base de datos permanece intacta.');
  } finally {
    await session.endSession();
  }
}

async function run() {
  const uri = obtenerMongoUri();
  const client = new MongoClient(uri);

  try {
    await client.connect();
    const db = client.db('reservas_deportivas');

    console.log('====================================================================');
    console.log(' PRUEBA DE TRANSACCIONES ACID MULTI-DOCUMENTO (reservas_deportivas)');
    console.log('====================================================================');

    // Limpieza previa idempotente solo del registro de prueba de éxito para poder re-ejecutar en vivo
    const prevExito = await db.collection('reservas').findOne({ _id: 'reserva_tx_exito_01' });
    if (prevExito) {
      await db.collection('reservas').deleteOne({ _id: 'reserva_tx_exito_01' });
      await db.collection('canchas').updateOne({ _id: 'cancha_002' }, { $inc: { cantidadReservas: -1 } });
    }

    // ------------------------------------------------------------------------
    // ESCENARIO 1: ÉXITO (commitTransaction)
    // ------------------------------------------------------------------------
    console.log('\n==================== ESCENARIO 1: ÉXITO (COMMIT) ====================');
    await imprimirEstado(db, 'ANTES DEL COMMIT', 'cancha_002', 'reserva_tx_exito_01');

    await ejecutarReservaTransaccional(client, db, {
      reservaId: 'reserva_tx_exito_01',
      usuarioId: 'usuario_001',
      canchaId: 'cancha_002',
      complejoId: 'complejo_001',
      fecha: '2026-10-20',
      inicio: '20:00',
      fin: '21:00',
      precio: 21000
    });

    await imprimirEstado(db, 'DESPUÉS DEL COMMIT', 'cancha_002', 'reserva_tx_exito_01');

    // ------------------------------------------------------------------------
    // ESCENARIO 2: FALLO PROVOCADO (abortTransaction / ROLLBACK)
    // Se intenta reservar cancha_012, que está activa: false (en mantenimiento).
    // Se insertará primero dentro de la sesión y luego fallará la validación
    // para demostrar que tanto el insertOne como el $inc se revierten.
    // ------------------------------------------------------------------------
    console.log('\n=============== ESCENARIO 2: FALLO PROVOCADO (ROLLBACK) ===============');
    await imprimirEstado(db, 'ANTES DEL ROLLBACK', 'cancha_012', 'reserva_tx_fallo_01');

    await ejecutarReservaTransaccional(client, db, {
      reservaId: 'reserva_tx_fallo_01',
      usuarioId: 'usuario_004',
      canchaId: 'cancha_012',
      complejoId: 'complejo_009',
      fecha: '2026-10-21',
      inicio: '19:00',
      fin: '20:00',
      precio: 13500
    });

    await imprimirEstado(db, 'DESPUÉS DEL ROLLBACK', 'cancha_012', 'reserva_tx_fallo_01');
  } finally {
    await client.close();
  }
}

run().catch(err => {
  console.error('Error ejecutando scripts/transaccion.js:', err.message);
  process.exit(1);
});
