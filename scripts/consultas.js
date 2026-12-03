// ============================================================================
// scripts/consultas.js - Consultas MQL de Lectura y Escritura (Sección 6)
// Base de datos: reservas_deportivas
// Ejecución recomendada (conectado al Replica Set con usuario de aplicación):
//   mongosh "<MONGO_URI>" --file scripts/consultas.js
// ============================================================================

const appDb = db.getSiblingDB("reservas_deportivas");

print("====================================================================");
print(" PROYECTO: reservas_deportivas | EJECUCIÓN DE CONSULTAS MQL (SECCIÓN 6)");
print("====================================================================\n");

// ----------------------------------------------------------------------------
// CONSULTAS DE LECTURA (READ)
// ----------------------------------------------------------------------------

// 1. Filtro por coincidencia exacta
// Necesidad del negocio: mostrar en la pantalla de inicio únicamente los
// complejos deportivos habilitados para recibir turnos (excluyendo predios en obra).
print("--- [LECTURA 1] Complejos deportivos activos (coincidencia exacta) ---");
const lectura1 = appDb.complejos.find({ activo: true }).toArray();
print(`Total encontrados: ${lectura1.length}`);
printjson(lectura1.map(c => ({ _id: c._id, nombre: c.nombre, ciudad: c.direccion.ciudad, activo: c.activo })));

// 2. Consulta con operador de comparación ($gt) sobre campo numérico
// Necesidad del negocio: permitir filtrar canchas premium o techadas cuyo
// valor por hora supera los $15.000 ARS y se encuentran activas.
print("\n--- [LECTURA 2] Canchas activas con precioHora > 15000 ($gt) ---");
const lectura2 = appDb.canchas.find({
  precioHora: { $gt: 15000 },
  activa: true
}).toArray();
print(`Total encontradas: ${lectura2.length}`);
printjson(lectura2.map(c => ({ _id: c._id, nombre: c.nombre, tipo: c.tipo, precioHora: c.precioHora })));

// 3. Consulta sobre propiedades anidadas mediante notación de punto (dot notation)
// Necesidad del negocio: listar los complejos habilitados dentro de una ciudad
// específica ("Mendoza") consultando el subdocumento embebido "direccion".
print('\n--- [LECTURA 3] Complejos activos en ciudad "Mendoza" (dot notation) ---');
const lectura3 = appDb.complejos.find({
  "direccion.ciudad": "Mendoza",
  activo: true
}).toArray();
print(`Total encontrados en Mendoza: ${lectura3.length}`);
printjson(lectura3.map(c => ({ _id: c._id, nombre: c.nombre, direccion: c.direccion })));

// 4. Proyección de campos con exclusión explícita de _id
// Necesidad del negocio: entregar al panel de administración una vista resumida
// de las reservas confirmadas (usuario, cancha, horario y precio) sin exponer _id.
print("\n--- [LECTURA 4] Reservas confirmadas con proyección excluyendo _id ---");
const lectura4 = appDb.reservas.find(
  { estado: "CONFIRMADA" },
  {
    _id: 0,
    usuarioId: 1,
    canchaId: 1,
    fecha: 1,
    horario: 1,
    precio: 1,
    estado: 1
  }
).toArray();
print(`Total reservas confirmadas: ${lectura4.length}`);
printjson(lectura4);

// 5. Filtro sobre elementos de un arreglo usando $all
// Necesidad del negocio: encontrar canchas que cumplan simultáneamente con dos
// requisitos clave para partidos nocturnos: "Césped sintético" e "Iluminación".
print("\n--- [LECTURA 5] Canchas con Césped sintético e Iluminación ($all) ---");
const lectura5 = appDb.canchas.find({
  caracteristicas: {
    $all: ["Césped sintético", "Iluminación"]
  }
}).toArray();
print(`Total canchas compatibles: ${lectura5.length}`);
printjson(lectura5.map(c => ({ _id: c._id, nombre: c.nombre, caracteristicas: c.caracteristicas })));

// ----------------------------------------------------------------------------
// OPERACIONES DE ESCRITURA (UPDATE & DELETE)
// ----------------------------------------------------------------------------

// 6. Actualización con $set: modifica un campo existente y agrega una propiedad nueva
// Necesidad del negocio: cuando el jugador abona la seña de una reserva pendiente,
// se cambia su estado a "CONFIRMADA" y se registra la marca temporal "fechaConfirmacion".
print("\n--- [ESCRITURA 1] Confirmar reserva_001 con $set (modifica estado + agrega fechaConfirmacion) ---");
print("Antes:");
printjson(appDb.reservas.findOne({ _id: "reserva_001" }, { _id: 1, estado: 1, fechaConfirmacion: 1 }));
const resUpdateSet = appDb.reservas.updateOne(
  { _id: "reserva_001" },
  {
    $set: {
      estado: "CONFIRMADA",
      fechaConfirmacion: new Date()
    }
  }
);
printjson(resUpdateSet);
print("Después:");
printjson(appDb.reservas.findOne({ _id: "reserva_001" }, { _id: 1, estado: 1, fechaConfirmacion: 1 }));

// 7. Actualización atómica con $inc sobre un contador numérico
// Necesidad del negocio: incrementar de forma atómica el contador histórico de
// reservas de "cancha_001" al confirmarse un turno, evitando condiciones de carrera.
print("\n--- [ESCRITURA 2] Incrementar cantidadReservas en cancha_001 con $inc ---");
print("Antes:");
printjson(appDb.canchas.findOne({ _id: "cancha_001" }, { _id: 1, nombre: 1, cantidadReservas: 1 }));
const resUpdateInc = appDb.canchas.updateOne(
  { _id: "cancha_001" },
  { $inc: { cantidadReservas: 1 } }
);
printjson(resUpdateInc);
print("Después:");
printjson(appDb.canchas.findOne({ _id: "cancha_001" }, { _id: 1, nombre: 1, cantidadReservas: 1 }));

// 8. Eliminación segura (deleteOne) con filtro estricto verificado antes con countDocuments y findOne
// Necesidad del negocio: depurar un registro de prueba controlado sin riesgo de
// borrar reservas reales de los complejos.
print("\n--- [ESCRITURA 3] Eliminación segura verificada (countDocuments + findOne + deleteOne) ---");
const filtroSeguro = {
  _id: "reserva_prueba_eliminar",
  estado: "PRUEBA_TEST",
  esRegistroDePrueba: true
};
const cantidadCoincidente = appDb.reservas.countDocuments(filtroSeguro);
print(`Documentos que coinciden con el criterio estricto antes de borrar: ${cantidadCoincidente}`);

if (cantidadCoincidente === 1) {
  print("Documento verificado antes de eliminar:");
  printjson(appDb.reservas.findOne(filtroSeguro, { _id: 1, estado: 1, fecha: 1, esRegistroDePrueba: 1 }));
  const resDelete = appDb.reservas.deleteOne(filtroSeguro);
  print("Resultado de deleteOne:");
  printjson(resDelete);
  print(`Total restante en colección reservas: ${appDb.reservas.countDocuments()}`);
} else {
  print("Aviso: el documento de prueba ya fue eliminado anteriormente (total reservas: " + appDb.reservas.countDocuments() + ").");
}

print("\n=== FIN DE EJECUCIÓN DE scripts/consultas.js ===");
