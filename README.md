# Sistema de Reservas de Complejos Deportivos (`reservas_deportivas`) — Proyecto Integrador NoSQL

Informe técnico final integrado correspondiente a las **Actividades Integrales (Fases 1, 2 y 3)** de la cátedra **Bases de Datos III** (Universidad Champagnat — Lic. Ignacio G Fontaine Digier).

---

## Tabla de Contenidos (Secciones 1 a 10)

1. [Presentación](#1-presentación)
2. [Modelo de datos](#2-modelo-de-datos)
3. [Cambios en el modelo](#3-cambios-en-el-modelo)
4. [Arquitectura](#4-arquitectura)
5. [Puesta en marcha](#5-puesta-en-marcha)
6. [Consultas MQL](#6-consultas-mql)
7. [Bitácora del failover](#7-bitácora-del-failover)
8. [Transacción ACID](#8-transacción-acid)
9. [Reporte de seguridad](#9-reporte-de-seguridad)
10. [Conclusiones](#10-conclusiones)

---

## 1. Presentación

### Contexto y problema de negocio

El proyecto **Sistema de Reservas de Complejos Deportivos (`reservas_deportivas`)** resuelve la gestión integral de turnos en predios multideporte (fútbol 5, fútbol 7, pádel y básquet). Tradicionalmente, la reserva de canchas mediante llamadas o mensajería informal genera superposición de horarios, desactualización de tarifas, falta de visibilidad de disponibilidad en tiempo real y ausencia de un historial unificado por jugador y predio.

La base de datos constituye el núcleo transaccional y de consulta de la plataforma: almacena el catálogo de complejos habilitados, el inventario de canchas con sus características y contadores de demanda, los perfiles de clientes/administradores y el ciclo de vida completo de cada reserva (`PENDIENTE`, `CONFIRMADA`, `CANCELADA`).

### Justificación del enfoque NoSQL orientado a documentos

El dominio presenta tres características donde **MongoDB** aporta ventajas directas frente a un esquema estrictamente normalizado:

1. **Lecturas orientadas al caso de uso sin JOINs costosos:** al visualizar la ficha de un complejo o el comprobante de una reserva, los datos satélite (dirección, contacto, franja horaria, resumen de cancha y estado de pago) se recuperan en una única lectura de documento.
2. **Flexibilidad estructural controlada por disciplina:** una cancha de pádel requiere tipo de pared (`Blindex`) y alquiler de paletas, mientras una de fútbol detalla tipo de césped y techo; una reserva confirmada incorpora comprobante de seña y extras, mientras una cancelada guarda motivo y fecha de baja.
3. **Alta disponibilidad y consistencia selectiva:** mediante *Replica Set* (`rs0`) se garantiza continuidad operativa ante la caída del nodo primario, y mediante transacciones ACID multi-documento se asegura consistencia estricta al confirmar turnos e incrementar contadores en paralelo.

> **Nota de evolución del proyecto:** El repositorio conserva el código fuente original de la aplicación web en Java / Spring Boot (correspondiente a la etapa inicial de ingeniería) e integra de forma unificada toda la implementación, scripts, infraestructura y evidencias NoSQL en MongoDB 8.0 exigidas para el examen final en la base **`reservas_deportivas`**.

---

## 2. Modelo de datos

La base de datos se denomina **`reservas_deportivas`** y se organiza en **cuatro colecciones principales**: `usuarios`, `complejos`, `canchas` y `reservas`. Todos los datos cargados en `scripts/data/` son ficticios y fueron redactados sin información personal real.

### 2.1 Colección `usuarios`

Almacena clientes que reservan turnos y administradores responsables de predios.

* **Esquema principal:** `_id` (`String`), `nombre` (`String`), `apellido` (`String`), `email` (`String`), `telefono` (`String`), `rol` (`"CLIENTE" | "ADMINISTRADOR"`), campos opcionales `perfilDeportivo` (`Object`), `mediosPagoGuardados` (`Array<String>`), `cuitFacturacion` (`String`), `complejosAdministrados` (`Array<String>`).
* **Patrón de acceso principal:** autenticar/consultar el perfil del jugador y sus preferencias deportivas por `_id` o `email`:
  ```javascript
  db.usuarios.findOne({ _id: "usuario_001" })
  ```

```json
{
  "_id": "usuario_001",
  "nombre": "Lucía",
  "apellido": "Giménez",
  "email": "lucia.gimenez@ejemplo.test",
  "telefono": "2615000101",
  "rol": "CLIENTE",
  "perfilDeportivo": {
    "deportePreferido": "FUTBOL",
    "posicionHabitual": "Mediocampista",
    "nivel": "INTERMEDIO"
  },
  "mediosPagoGuardados": ["Mercado Pago", "Efectivo"]
}
```

### 2.2 Colección `complejos`

Representa los establecimientos deportivos habilitados o en mantenimiento.

* **Esquema principal:** `_id` (`String`), `nombre` (`String`), `descripcion` (`String`), `direccion` (`Object`: `calle`, `numero`, `ciudad`, `provincia`), `contacto` (`Object`: `telefono`, `email`), `servicios` (`Array<String>`), `activo` (`Boolean`), campos opcionales `estacionamientoDetalle` (`Object`), `horarioAtencion` (`Object`), `mantenimiento` (`Object`).
* **Patrón de acceso principal:** listar los complejos activos en la ciudad seleccionada por el usuario:
  ```javascript
  db.complejos.find({ "direccion.ciudad": "Mendoza", activo: true })
  ```

```json
{
  "_id": "complejo_001",
  "nombre": "Complejo Deportivo Los Andes",
  "descripcion": "Predio urbano con canchas de fútbol 5, fútbol 7 y pádel iluminadas.",
  "direccion": {
    "calle": "Av. Los Deportes",
    "numero": 1500,
    "ciudad": "Mendoza",
    "provincia": "Mendoza"
  },
  "contacto": {
    "telefono": "2615001001",
    "email": "contacto.losandes@ejemplo.test"
  },
  "servicios": ["Estacionamiento", "Vestuario", "Iluminación", "Bar", "Wifi"],
  "estacionamientoDetalle": {
    "gratuito": true,
    "capacidadVehiculos": 35,
    "vigilado": true
  },
  "horarioAtencion": {
    "apertura": "09:00",
    "cierre": "23:30"
  },
  "activo": true
}
```

### 2.3 Colección `canchas`

Almacena cada cancha ofrecida por los complejos, con su tarifa, disciplina y contador histórico de reservas.

* **Esquema principal:** `_id` (`String`), `complejoId` (`String → complejos._id`), `nombre` (`String`), `deporte` (`String`), `tipo` (`String`), `capacidad` (`Number`), `precioHora` (`Number`), `caracteristicas` (`Array<String>`), `activa` (`Boolean`), `cantidadReservas` (`Number`), campos opcionales `especificacionesCancha` (`Object`), `alquilerPaletas` (`Boolean`), `observacionMantenimiento` (`String`).
* **Patrón de acceso principal:** filtrar canchas activas por predio, precio máximo/mínimo y características simultáneas requeridas:
  ```javascript
  db.canchas.find({ complejoId: "complejo_001", activa: true })
  ```

```json
{
  "_id": "cancha_001",
  "complejoId": "complejo_001",
  "nombre": "Cancha 1 - Principal",
  "deporte": "FUTBOL",
  "tipo": "FUTBOL_5",
  "capacidad": 10,
  "precioHora": 18000,
  "caracteristicas": ["Césped sintético", "Iluminación", "Vestuario", "Gradas"],
  "especificacionesCancha": {
    "medidasMetros": "25x15",
    "tipoCesped": "Monofilamento 50mm",
    "techoCerrado": false
  },
  "activa": true,
  "cantidadReservas": 14
}
```

### 2.4 Colección `reservas`

Registra cada turno reservado, vinculando cliente, cancha y complejo, junto con el horario, estado e historial comercial.

* **Esquema principal:** `_id` (`String`), `usuarioId` (`String → usuarios._id`), `canchaId` (`String → canchas._id`), `complejoId` (`String → complejos._id`), `fecha` (`String ISO`), `horario` (`Object`: `inicio`, `fin`), `cancha` (`Object`: resumen), `complejo` (`Object`: resumen), `precio` (`Number`), `estado` (`"PENDIENTE" | "CONFIRMADA" | "CANCELADA"`), `fechaCreacion` (`String ISO`), campos opcionales `pago` (`Object`), `serviciosAdicionales` (`Array<String>`), `cancelacion` (`Object`), `fechaConfirmacion` (`Date`).
* **Patrón de acceso principal:** verificar disponibilidad por cancha y fecha para impedir superposición de turnos, y listar historial de un usuario:
  ```javascript
  db.reservas.find({ canchaId: "cancha_001", fecha: "2026-10-12", estado: "CONFIRMADA" })
  ```

```json
{
  "_id": "reserva_002",
  "usuarioId": "usuario_002",
  "canchaId": "cancha_004",
  "complejoId": "complejo_003",
  "fecha": "2026-10-12",
  "horario": {
    "inicio": "19:00",
    "fin": "20:00"
  },
  "cancha": {
    "nombre": "Pádel Cristal 1",
    "deporte": "PADEL",
    "tipo": "PADEL_DOBLES"
  },
  "complejo": {
    "nombre": "Arena Sur Club"
  },
  "precio": 14000,
  "estado": "CONFIRMADA",
  "serviciosAdicionales": ["Alquiler de 2 paletas", "Tubo de pelotas"],
  "pago": {
    "metodo": "Mercado Pago",
    "estadoPago": "SEÑA_ABONADA",
    "senaAbonada": 7000,
    "moneda": "ARS"
  },
  "fechaCreacion": "2026-10-04T11:00:00Z"
}
```

### 2.5 Fundamentación: Anidar (*Embedded*) vs. Referenciar (*References*)

| Decisión de modelado | Estrategia | Justificación basada en patrones de acceso |
|---|---|---|
| `complejos.direccion` y `complejos.contacto` | **Anidado** | Son pocos campos fijos (1 a 1), pertenecen exclusivamente al complejo y siempre se muestran juntos al abrir la ficha del predio (patrón: consultar complejos por ciudad y mostrar su tarjeta completa). |
| `reservas.horario`, `reservas.pago`, `reservas.cancelacion` | **Anidado** | El rango horario y el detalle de seña o cancelación carecen de sentido fuera de esa reserva puntual y se consultan junto con ella en el comprobante del usuario. |
| Resumen `reservas.cancha` y `reservas.complejo` | **Anidado (snapshot)** | Al mostrar `"Mis Reservas"` o el tablero diario de turnos, evita hacer `$lookup` contra `canchas` y `complejos` en cada fila para datos de baja volatilidad (nombre, deporte y tipo). |
| `canchas.complejoId` → `complejos._id` | **Referencia** | Un complejo agrupa múltiples canchas que cambian de tarifa o disponibilidad de manera independiente; referenciar evita duplicar los datos del predio en cada cancha y evita documentos ilimitados. |
| `reservas.usuarioId` → `usuarios._id` y `reservas.canchaId` → `canchas._id` | **Referencia** | Un usuario y una cancha acumulan cientos o miles de reservas históricas sin cota fija; mantener colecciones separadas evita exceder el límite de 16 MB por documento y permite actualizar perfiles o tarifas en un solo lugar. |

### 2.6 Variaciones de estructura justificadas por el negocio (`scripts/data/`)

En cada colección principal existen más de 3 documentos con diferencias estructurales reales del dominio:

* **`usuarios.json` (10 documentos):** `usuario_001`, `usuario_002`, `usuario_004` y `usuario_007` incorporan `perfilDeportivo` (deporte, posición, nivel) para clientes recurrentes, mientras `usuario_005` y `usuario_010` aún no completaron ese perfil opcional. En cambio, `usuario_003`, `usuario_006` y `usuario_009` (`rol: "ADMINISTRADOR"`) omiten `perfilDeportivo` y agregan `cuitFacturacion` y el arreglo `complejosAdministrados`.
* **`complejos.json` (10 documentos):** `complejo_001` y `complejo_002` incluyen `estacionamientoDetalle`; `complejo_001` y `complejo_005` incluyen `horarioAtencion`; las listas `servicios` varían de 1 ítem (`complejo_009`) a 6 ítems (`complejo_005`); y `complejo_009` (`activo: false`) añade el subdocumento `mantenimiento` con motivo y fecha estimada de reapertura.
* **`canchas.json` (12 documentos):** `cancha_001`, `cancha_002` y `cancha_003` (Fútbol) poseen `especificacionesCancha` con medidas y tipo de césped, mientras `cancha_004` y `cancha_008` (Pádel) cambian la estructura de `especificacionesCancha` (`tipoPared: "Blindex"`, `superficie`) y suman `alquilerPaletas: true`. Además, `cancha_012` (`activa: false`) agrega `observacionMantenimiento` y reduce `caracteristicas` a 1 elemento.
* **`reservas.json` (11 documentos iniciales):** `reserva_002`, `reserva_004` y `reserva_006` incluyen el subdocumento `pago` (`metodo`, `estadoPago`, `senaAbonada`); `reserva_002` y `reserva_004` añaden `serviciosAdicionales`; `reserva_001` y `reserva_005` (`PENDIENTE`) carecen de `pago`; `reserva_008` y `reserva_010` (`CANCELADA`) añaden `cancelacion`; y `reserva_prueba_eliminar` (`esRegistroDePrueba: true`) permite demostrar una baja controlada sin tocar turnos reales.

---

## 3. Cambios en el modelo

Entre la entrega conceptual de Fase 1, la implementación CRUD de Fase 2 y la integración final de Fase 3 se aplicaron los siguientes ajustes justificados:

1. **Unificación del nombre de base de datos:** en Fase 3 existía una divergencia (`sistema_reservas` vs. `reservas_deportivas`). Se estandarizó todo el ecosistema (datos de sembrado, consultas, failover, transacción y usuarios de seguridad) bajo **`reservas_deportivas`**.
2. **Alineación completa de la Transacción ACID al dominio real:** el borrador inicial de Fase 3 utilizaba una colección genérica `eventos` y campos de asientos (`cuposDisponibles`). Se reemplazó por la lógica real del proyecto en [scripts/transaccion.js](scripts/transaccion.js), operando atómicamente sobre **`reservas`** y **`canchas`** (verificando estado `activa` y ausencia de solapamiento antes de confirmar la inserción y el incremento de `cantidadReservas`).
3. **Incorporación de campos operativos opcionales:** se consolidó `cantidadReservas` en `canchas` (necesario para `$inc` atómico en MQL y en la transacción) y se agregaron subdocumentos opcionales (`pago`, `cancelacion`, `mantenimiento`, `especificacionesCancha`, `perfilDeportivo`) en los JSON de `scripts/data/` para reflejar variaciones de negocio reales.
4. **Reorganización de carpetas y seguridad sin secretos:** se renombró `scripts/seed/` a `scripts/data/`, se convirtieron los scripts `.js.txt` en módulos `.js` ejecutables con rutas relativas (`scripts/consultas.js`, `scripts/insercion-continua.js`, `scripts/transaccion.js`), se incorporó [config/mongod.conf](config/mongod.conf) y se externalizaron credenciales en `.env` (ignorado en `.gitignore`).

---

## 4. Arquitectura

El sistema opera contra un **Replica Set local de tres nodos (`rs0`)** con tolerancia a fallos automática, autenticación obligatoria entre clientes y servidor (`SCRAM-SHA-256`) y autenticación interna entre nodos mediante clave compartida (`keyFile`):

* **Nodo 1 (`n1` — Puerto `27027`):** **Primario** inicial (`priority: 2`, `vote: 1`). Procesa todas las lecturas/escrituras de la aplicación y registra operaciones en su `oplog.rs`.
* **Nodo 2 (`n2` — Puerto `27028`):** **Secundario** (`priority: 1`, `vote: 1`). Mantiene copia completa replicada de `reservas_deportivas` y asume automáticamente como nuevo Primario ante la caída de `n1`.
* **Nodo 3 (`n3` — Puerto `27029`):** **Árbitro** (`arbiterOnly: true`, `vote: 1`). No almacena documentos de negocio; participa en `heartbeats` cada 2 segundos y aporta el voto necesario para alcanzar mayoría (*quorum* 2 de 3) durante las elecciones.

> *Nota operativa:* Se asignaron los puertos `27027`, `27028` y `27029` para aislar el Replica Set `rs0` del servicio standalone por defecto en `27017` y evitar colisiones de puertos o permisos de sistema operativo al replicar el entorno en distintas computadoras.

```mermaid
flowchart TB
    ANON["Cliente Anónimo<br/>Sin credenciales"] -.->|"RECHAZADO (auth enabled)"| RS
    APP["Aplicación / Scripts (Node.js y mongosh)<br/>Usuario: appReservasUser (readWrite en reservas_deportivas)"] -->|"URI Replica Set + SCRAM"| RS

    subgraph RS ["MongoDB Replica Set 'rs0' · keyFile interno"]
        P["Nodo 1 - Primario<br/>127.0.0.1:27027 · Prioridad 2"]
        S["Nodo 2 - Secundario<br/>127.0.0.1:27028 · Prioridad 1"]
        A["Nodo 3 - Árbitro<br/>127.0.0.1:27029 · Sin datos"]
        P <-->|"Replicación Oplog"| S
        S -.->|"Voto"| A
        P -.->|"Heartbeats"| A
    end
```

![Diagrama de arquitectura del Replica Set rs0 y modelo de seguridad](docs/img/arquitectura-replica-set.png)

*La figura muestra el flujo autenticado de los scripts hacia el clúster `rs0`, el rechazo explícito de conexiones anónimas, el alcance limitado del usuario `appReservasUser`, la replicación de Oplog entre `27027` y `27028`, y la participación del árbitro `27029` junto con el archivo compartido `keyFile`.*

---

## 5. Puesta en marcha

Estos pasos fueron probados desde cero y utilizan únicamente rutas relativas desde la raíz del repositorio:

### Requisitos previos
* **MongoDB Community Server 8.0** (`mongod` en el `PATH`).
* **MongoDB Shell (`mongosh`)** y **MongoDB Database Tools (`mongoimport`)**.
* **Node.js** (v18 o superior) y `npm`.

### Paso 1: Clonar repositorio e instalar dependencias Node.js

```bash
git clone https://github.com/<tu-usuario>/<tu-repositorio>.git
cd <tu-repositorio>
npm install
```

### Paso 2: Preparar carpetas locales, `keyFile` y configuraciones de los 3 nodos

El script auxiliar [scripts/preparar-nodos.js](scripts/preparar-nodos.js) genera localmente `./mongo-rs/` (excluido de Git en `.gitignore`) tomando la plantilla [config/mongod.conf](config/mongod.conf): crea los directorios `n1/data`, `n2/data`, `n3/data`, genera un `keyFile` aleatorio base64 y crea `n1.conf` (`27027`), `n2.conf` (`27028`) y `n3.conf` (`27029`) con `authorization: "enabled"`:

```bash
node scripts/preparar-nodos.js
```

### Paso 3: Iniciar los tres nodos `mongod`

Abrir **tres terminales** (o procesos en segundo plano) en la raíz del repositorio y lanzar cada nodo:

```bash
# Terminal 1 (Nodo Primario - 27027)
mongod --config ./mongo-rs/n1.conf

# Terminal 2 (Nodo Secundario - 27028)
mongod --config ./mongo-rs/n2.conf

# Terminal 3 (Nodo Árbitro - 27029)
mongod --config ./mongo-rs/n3.conf
```

*(En Windows PowerShell también pueden lanzarse en segundo plano con `Start-Process mongod -ArgumentList "--config","./mongo-rs/n1.conf"` y análogo para `n2` y `n3`).*

### Paso 4: Inicializar `rs0` y crear usuarios de seguridad

Conectarse al nodo `27027` aprovechando la *Localhost Exception* inicial antes de crear cuentas:

```bash
mongosh "mongodb://127.0.0.1:27027"
```

Dentro de `mongosh`, ejecutar en secuencia:

```javascript
// 1. Inicializar Replica Set rs0
rs.initiate({
  _id: "rs0",
  members: [
    { _id: 0, host: "127.0.0.1:27027", priority: 2 },
    { _id: 1, host: "127.0.0.1:27028", priority: 1 },
    { _id: 2, host: "127.0.0.1:27029", arbiterOnly: true }
  ]
});

// Esperar unos segundos hasta ver PRIMARY en db.hello().isWritablePrimary

// 2. Crear usuario administrador en la base admin (reemplazar contraseña de ejemplo)
db.getSiblingDB("admin").createUser({
  user: "adminSistema",
  pwd: "<PASSWORD_ADMIN_SEGURA>",
  roles: [{ role: "root", db: "admin" }]
});

// 3. Autenticarse inmediatamente como admin (al crearse el primer usuario se cierra la excepción localhost)
db.getSiblingDB("admin").auth("adminSistema", "<PASSWORD_ADMIN_SEGURA>");

// 4. Crear usuario de aplicación con privilegios mínimos sobre reservas_deportivas
db.getSiblingDB("reservas_deportivas").createUser({
  user: "appReservasUser",
  pwd: "<PASSWORD_APP_SEGURA>",
  roles: [{ role: "readWrite", db: "reservas_deportivas" }]
});

// 5. Confirmar estado saludable de los 3 nodos
rs.status().members.map(m => ({ id: m._id, name: m.name, stateStr: m.stateStr, health: m.health }));
```

### Paso 5: Configurar `.env` e importar los datos de prueba (`scripts/data/`)

1. Copiar [.env.example](.env.example) como `.env` (ignorado por Git) y completar las credenciales del **usuario de aplicación** (`appReservasUser`):
   ```ini
   MONGO_URI=mongodb://appReservasUser:<PASSWORD_APP_SEGURA>@127.0.0.1:27027,127.0.0.1:27028/reservas_deportivas?replicaSet=rs0&authSource=reservas_deportivas
   MONGO_DB=reservas_deportivas
   ```
2. Importar las cuatro colecciones en `reservas_deportivas` autenticándose como `appReservasUser`:

```bash
mongoimport --uri="mongodb://appReservasUser:<PASSWORD_APP_SEGURA>@127.0.0.1:27027,127.0.0.1:27028/reservas_deportivas?replicaSet=rs0&authSource=reservas_deportivas" --collection=usuarios  --file=scripts/data/usuarios.json  --jsonArray --drop
mongoimport --uri="mongodb://appReservasUser:<PASSWORD_APP_SEGURA>@127.0.0.1:27027,127.0.0.1:27028/reservas_deportivas?replicaSet=rs0&authSource=reservas_deportivas" --collection=complejos --file=scripts/data/complejos.json --jsonArray --drop
mongoimport --uri="mongodb://appReservasUser:<PASSWORD_APP_SEGURA>@127.0.0.1:27027,127.0.0.1:27028/reservas_deportivas?replicaSet=rs0&authSource=reservas_deportivas" --collection=canchas   --file=scripts/data/canchas.json   --jsonArray --drop
mongoimport --uri="mongodb://appReservasUser:<PASSWORD_APP_SEGURA>@127.0.0.1:27027,127.0.0.1:27028/reservas_deportivas?replicaSet=rs0&authSource=reservas_deportivas" --collection=reservas  --file=scripts/data/reservas.json  --jsonArray --drop
```

### Paso 6: Ejecutar scripts integrados (siempre como usuario de aplicación)

```bash
# Ejecutar las 8 consultas MQL (Sección 6)
mongosh "mongodb://appReservasUser:<PASSWORD_APP_SEGURA>@127.0.0.1:27027,127.0.0.1:27028/reservas_deportivas?replicaSet=rs0&authSource=reservas_deportivas" --file scripts/consultas.js

# Ejecutar transacción ACID con los 3 nodos activos (Sección 8)
node scripts/transaccion.js

# Ejecutar prueba continua y detener el nodo 27027 para verificar failover (Sección 7)
node scripts/insercion-continua.js
```

---

## 6. Consultas MQL

Todas las consultas se encuentran comentadas y listas para ejecutar en [scripts/consultas.js](scripts/consultas.js) utilizando el usuario `appReservasUser`.

### Lectura 1 — Filtro por coincidencia exacta
* **Problema de negocio:** Mostrar en la pantalla principal únicamente los complejos deportivos habilitados (`activo: true`), ocultando predios cerrados por refacción como `complejo_009`.

```javascript
db.complejos.find({ activo: true })
```

![Lectura 1: Complejos deportivos activos](docs/img/consulta-01-complejos-activos.png)

*La captura muestra 9 complejos devueltos sobre un total de 10 y demuestra que la coincidencia exacta excluye correctamente al predio `complejo_009` cuyo campo `activo` es `false`.*

---

### Lectura 2 — Operador de comparación (`$gt`)
* **Problema de negocio:** Permitir filtrar canchas habilitadas cuya tarifa por hora supere los \$15.000 ARS (`precioHora > 15000`) para destacar opciones techadas o de fútbol 7.

```javascript
db.canchas.find({ precioHora: { $gt: 15000 }, activa: true })
```

![Lectura 2: Canchas activas con precioHora mayor a 15000](docs/img/consulta-02-canchas-precio-gt.png)

*La captura muestra las 8 canchas activas devueltas (de \$15.500 a \$24.000) y demuestra el filtrado numérico mediante `$gt` combinado con estado activo.*

---

### Lectura 3 — Propiedades anidadas con notación de punto (*dot notation*)
* **Problema de negocio:** Listar complejos activos ubicados específicamente en la ciudad de `"Mendoza"` navegando dentro del documento embebido `direccion`.

```javascript
db.complejos.find({ "direccion.ciudad": "Mendoza", activo: true })
```

![Lectura 3: Complejos activos en Mendoza mediante dot notation](docs/img/consulta-03-complejos-ciudad-dot.png)

*La captura muestra los 4 complejos activos en `"Mendoza"` (`complejo_001`, `complejo_002`, `complejo_005`, `complejo_010`) y demuestra que la notación de punto consulta directamente campos dentro de objetos anidados sin realizar joins.*

---

### Lectura 4 — Proyección de campos excluyendo explícitamente `_id`
* **Problema de negocio:** Entregar al panel de recepción un listado simplificado de turnos confirmados (`estado: "CONFIRMADA"`) ocultando el identificador interno `_id` para simplificar la vista.

```javascript
db.reservas.find(
  { estado: "CONFIRMADA" },
  { _id: 0, usuarioId: 1, canchaId: 1, fecha: 1, horario: 1, precio: 1, estado: 1 }
)
```

![Lectura 4: Proyección de reservas confirmadas sin _id](docs/img/consulta-04-reservas-proyeccion.png)

*La captura muestra 6 reservas confirmadas únicamente con sus campos operativos (`usuarioId`, `canchaId`, `fecha`, `horario`, `precio`, `estado`) y demuestra la exclusión explícita de `_id: 0` en la proyección.*

---

### Lectura 5 — Filtro sobre arreglo con `$all`
* **Problema de negocio:** Buscar canchas que cuenten simultáneamente con `"Césped sintético"` e `"Iluminación"` dentro del arreglo `caracteristicas` para partidos nocturnos.

```javascript
db.canchas.find({
  caracteristicas: { $all: ["Césped sintético", "Iluminación"] }
})
```

![Lectura 5: Canchas con césped sintético e iluminación mediante $all](docs/img/consulta-05-canchas-all.png)

*La captura muestra 7 canchas compatibles y demuestra que `$all` exige la presencia conjunta de todos los elementos indicados dentro del arreglo sin importar su orden ni elementos extra.*

---

### Escritura 1 — Actualización con `$set` (modifica campo existente y agrega campo nuevo)
* **Problema de negocio:** Confirmar la reserva pendiente `"reserva_001"` cambiando `estado` a `"CONFIRMADA"` y registrando la propiedad nueva `fechaConfirmacion`.

```javascript
db.reservas.updateOne(
  { _id: "reserva_001" },
  { $set: { estado: "CONFIRMADA", fechaConfirmacion: new Date() } }
)
```

![Escritura 1: Actualización con $set y nuevo campo fechaConfirmacion](docs/img/consulta-06-update-set.png)

*La captura exhibe el antes (`estado: 'PENDIENTE'`, sin `fechaConfirmacion`), el resultado `modifiedCount: 1` y el después con ambos cambios aplicados, demostrando la modificación en sitio y la flexibilidad para añadir campos.*

---

### Escritura 2 — Actualización atómica con `$inc`
* **Problema de negocio:** Sumar `+1` al contador `cantidadReservas` de `"cancha_001"` de forma atómica sin riesgo de pérdida de actualizaciones concurrentes.

```javascript
db.canchas.updateOne(
  { _id: "cancha_001" },
  { $inc: { cantidadReservas: 1 } }
)
```

![Escritura 2: Incremento atómico de cantidadReservas con $inc](docs/img/consulta-07-update-inc.png)

*La captura muestra `cantidadReservas` pasando exactamente de `14` a `15` con `modifiedCount: 1`, demostrando atomicidad en contadores numéricos.*

---

### Escritura 3 — Eliminación segura verificada antes con `countDocuments` y `findOne`
* **Problema de negocio:** Depurar un registro temporal de pruebas (`_id: "reserva_prueba_eliminar"`) verificando previamente con filtro estricto que existe un único documento coincidente antes de ejecutar `deleteOne()`.

```javascript
const filtroSeguro = {
  _id: "reserva_prueba_eliminar",
  estado: "PRUEBA_TEST",
  esRegistroDePrueba: true
};
const cantidad = db.reservas.countDocuments(filtroSeguro);
if (cantidad === 1) {
  db.reservas.findOne(filtroSeguro);
  db.reservas.deleteOne(filtroSeguro);
}
```

![Escritura 3: Eliminación segura verificada previamente](docs/img/consulta-08-delete-seguro.png)

*La captura muestra la verificación previa (`1` documento coincidente y su inspección con `findOne`), la confirmación `deletedCount: 1` y el conteo final de `10` reservas activas intactas.*

---

## 7. Bitácora del failover

Para validar la tolerancia a fallos se ejecutó [scripts/insercion-continua.js](scripts/insercion-continua.js) (cliente oficial Node.js `mongodb` autenticado como `appReservasUser` contra `127.0.0.1:27027,127.0.0.1:27028/?replicaSet=rs0`).

### Paso 1 — Estado inicial y escritura continua en Primario (`27027`)

Con los 3 nodos activos (`27027 PRIMARY`, `27028 SECONDARY`, `27029 ARBITER`), el script inserta documentos en `reservas_deportivas.logs_failover` a razón de 1 registro por segundo sobre el Primario `127.0.0.1:27027` (intentos `#01` a `#33`).

![Estado inicial del Replica Set e inserción continua sobre primario 27027](docs/img/failover-01-estado-inicial.png)

*La captura muestra el `rs.status()` inicial con los 3 nodos sanos (`health: 1`) y las inserciones continuas exitosas apuntando al primario `127.0.0.1:27027`.*

### Paso 2 — Caída abrupta de `27027`, elección automática y promoción de `27028`

1. A las `03:01:42` (luego del intento `#33`), se detuvo de forma abrupta el proceso `mongod` del puerto `27027`.
2. En el intento `#34` (`03:01:43`), el cliente capturó `connect ECONNREFUSED 127.0.0.1:27027` mientras los nodos sobrevivientes detectaban la ausencia de *heartbeats*.
3. El **Secundario (`127.0.0.1:27028`)** y el **Árbitro (`127.0.0.1:27029`)** conformaron quórum (2 de 3 votos) y eligieron automáticamente a **`127.0.0.1:27028` como nuevo `PRIMARY`**.
4. En **6 segundos** (`03:01:49`, intento `#35`), el driver reintentó de forma transparente y continuó insertando hasta finalizar los 45 intentos contra el nuevo Primario `127.0.0.1:27028`.

![Caída de 27027, elección automática y reanudación en el nuevo primario 27028](docs/img/failover-02-caida-y-eleccion.png)

*La captura muestra la transición en vivo: último acierto en `27027` (`#33`), detección de caída en `#34`, reanudación automática en `#35`..`#45` sobre `127.0.0.1:27028`, y la salida de `db.hello()` en `27028` confirmando `isWritablePrimary: true` y `primary: '127.0.0.1:27028'`.*

> **Consideración técnica con árbitro:** Durante la caída de `27027`, queda un único nodo con datos (`27028`). Si una operación exige `writeConcern: { w: "majority" }`, no puede confirmarse la mayoría de nodos portadores de datos hasta que `27027` vuelva a línea (`waiting for replication timed out`), mientras que las escrituras estándar siguen operativas gracias al quórum electoral con el árbitro. Además, en Windows en idioma español, ante un nodo caído es preferible verificar el liderazgo mediante `db.hello()`, ya que el mensaje de error del socket del sistema operativo en `rs.status()` puede incluir caracteres ANSI locales no UTF-8.

---

## 8. Transacción ACID

Para garantizar consistencia total al registrar un turno, [scripts/transaccion.js](scripts/transaccion.js) implementa una **transacción multi-documento** ejecutada **con los 3 nodos del Replica Set activos** y autenticada como **`appReservasUser`**.

### Diseño e implementación comentada

Todas las operaciones reciben `{ session }` explícitamente dentro de `session.startTransaction({ readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } })`:

```javascript
// Fragmento central de scripts/transaccion.js (todas las operaciones ligadas a { session })
session.startTransaction({
  readConcern: { level: 'snapshot' },
  writeConcern: { w: 'majority' }
});

const cancha = await canchasCol.findOne({ _id: canchaId }, { session });
const conflicto = await reservasCol.findOne(
  { _id: { $ne: reservaId }, canchaId, fecha, 'horario.inicio': inicio, estado: { $in: ['CONFIRMADA', 'PENDIENTE'] } },
  { session }
);

// 1. Insertar reserva dentro de la transacción
await reservasCol.insertOne(nuevaReserva, { session });
// 2. Incrementar contador de la cancha dentro de la transacción
await canchasCol.updateOne({ _id: canchaId }, { $inc: { cantidadReservas: 1 } }, { session });

// 3. Validaciones de reglas de negocio críticas
if (!cancha.activa) {
  throw new Error(`Regla de negocio violada: la cancha "${canchaId}" está INACTIVA...`);
}
if (conflicto) {
  throw new Error(`Regla de negocio violada: horario ocupado...`);
}

await session.commitTransaction(); // En catch: await session.abortTransaction();
```

### Escenario 1 — Éxito (`commitTransaction()`)

Reserva `"reserva_tx_exito_01"` sobre `"cancha_002"` (`activa: true`, horario libre `2026-10-20 20:00-21:00`):
* **Antes:** `cancha_002.cantidadReservas = 9` y la reserva es `null`.
* **Después del commit:** ambas colecciones reflejan el cambio de forma atómica (`cantidadReservas: 10` y `"reserva_tx_exito_01"` con estado `"CONFIRMADA"`).

![Escenario 1 de transacción ACID: éxito con commitTransaction](docs/img/transaccion-01-exito-commit.png)

*La captura evidencia el estado antes y después del `COMMIT`, demostrando persistencia conjunta en `canchas` y `reservas`.*

### Escenario 2 — Fallo provocado y Rollback (`abortTransaction()`)

Intento de reserva `"reserva_tx_fallo_01"` sobre `"cancha_012"`, que posee `activa: false` (en obra). La transacción realiza primero la inserción tentativa y el `$inc` de `cantidadReservas` dentro de la sesión, y luego detecta la regla de negocio violada disparando `abortTransaction()`:
* **Antes:** `cancha_012.cantidadReservas = 3`, `activa: false`, reserva `null`.
* **Después del rollback:** tanto la reserva tentativa como el incremento temporal del contador se revierten por completo (`cantidadReservas: 3`, reserva `null`).

![Escenario 2 de transacción ACID: fallo provocado y abortTransaction](docs/img/transaccion-02-fallo-rollback.png)

*La captura demuestra el rollback completo ante violación de regla de negocio, dejando la base de datos intacta sin datos huérfanos ni contadores desfasados.*

---

## 9. Reporte de seguridad

### Configuración obligatoria en [config/mongod.conf](config/mongod.conf)

```yaml
security:
  authorization: "enabled"
  keyFile: "./mongo-rs/keyFile"
```

* Ninguna contraseña real ni el archivo `keyFile` se suben al repositorio (ambos bloqueados en `.gitignore`).
* El archivo compartido `keyFile` autentica a los tres nodos del Replica Set `rs0` entre sí para impedir que un nodo no autorizado se una al clúster o replique el `oplog`.

### Roles y principio de mínimo privilegio

| Usuario | Base de autenticación | Rol asignado | Propósito |
|---|---|---|---|
| `adminSistema` | `admin` | `root` | Creación inicial de usuarios y administración del clúster. **Nunca lo usan los scripts de negocio.** |
| `appReservasUser` | `reservas_deportivas` | `readWrite` únicamente sobre `reservas_deportivas` | Utilizado por [scripts/consultas.js](scripts/consultas.js), [scripts/insercion-continua.js](scripts/insercion-continua.js) y [scripts/transaccion.js](scripts/transaccion.js). |

### Prueba de acceso anónimo rechazado y mínimo privilegio

![Prueba de seguridad: acceso anónimo rechazado y privilegio mínimo](docs/img/seguridad-auth-rechazado.png)

*La captura demuestra tres hechos verificados en vivo: (1) cualquier intento anónimo sin usuario ni contraseña recibe `MongoServerError: Command find requires authentication`; (2) `appReservasUser` es rechazado con `not authorized on admin` si intenta ejecutar tareas administrativas (`createUser`); y (3) únicamente puede leer y escribir dentro de `reservas_deportivas`.*

### Mitigación frente a ataques a servidores expuestos

Históricamente, campañas automatizadas de secuestro de datos (*ransomware*) escanean servidores MongoDB expuestos en puertos por defecto sin autenticación habilitada para vaciar colecciones y exigir rescates. Con `security.authorization: "enabled"`, `bindIp: 127.0.0.1`, autenticación interna `keyFile` entre nodos y segregación de privilegios (`readWrite` limitado a una sola base para la aplicación), un atacante sin credenciales válidas es bloqueado antes de acceder a cualquier colección o comando administrativo.

---

## 10. Conclusiones

### Aprendizajes principales
* **Diseño guiado por consultas:** decidir entre documentos anidados (`direccion`, `horario`, `pago`) y referencias (`complejoId`, `canchaId`, `usuarioId`) a partir de los patrones de acceso reales permite lecturas rápidas sin generar documentos sin cota ni duplicación inmanejable.
* **Resiliencia en acción:** un Replica Set con Primario, Secundario y Árbitro garantiza tolerancia a fallos con recuperación en segundos, siempre considerando cómo impacta el árbitro sobre el *quórum* y las confirmaciones `w: "majority"`.
* **Consistencia y seguridad por diseño:** las transacciones ACID en MongoDB exigen Replica Set y pasar `{ session }` en cada operación, mientras que `authorization: enabled`, `keyFile` y usuarios con mínimo privilegio protegen el sistema desde la capa de motor.

### Mejoras propuestas para una próxima versión
1. **Índice compuesto único anti-solapamiento:** crear un índice único parcial `{ canchaId: 1, fecha: 1, "horario.inicio": 1 }` filtrado por `estado: { $in: ["CONFIRMADA", "PENDIENTE"] }` para garantizar a nivel de motor que dos usuarios no puedan reservar el mismo turno ni siquiera bajo concurrencia extrema.
2. **Tercer nodo con datos en reemplazo del árbitro:** en un despliegue productivo, sustituir el árbitro por un segundo nodo Secundario con datos completos para tolerar caídas de un nodo manteniendo confirmaciones `w: "majority"` sin demoras.
3. **Pipelines de agregación analíticos:** incorporar agregaciones (`$match`, `$group`, `$sort`) para calcular recaudación mensual por complejo y franjas horarias de mayor ocupación.
