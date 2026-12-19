const prisma = require('../utils/prisma');
const mysql  = require('mysql2/promise');
const { encrypt, decrypt } = require('./siscadre/encryption');
const { upsertContratoDesdeOrden, wanHeredableDelContrato, camposWanHeredada } = require('./ordenes.controller');
const { TIPOS_NOC_TECNICO } = require('../utils/tipoOrden');
const { sedesQueAtiende } = require('../utils/sedeApoyo');
const { conCandado, candadoConexion } = require('../utils/siscadreLock');
const { leerConfig: leerConfigAuto } = require('../jobs/siscadreAuto');
const { elegirNServicio } = require('../utils/nServicioSiscadre');


// Mismos tipos que ordenes.controller.js — que el NOC completa manualmente sin técnico
const TIPOS_NOC_COMPLETA = [
  'CORTE_DEUDA_I', 'CORTE_SOLICITUD_I',
  'CAMBIO_TITULAR_I', 'CAMBIO_PLAN_I', 'CAMBIO_CONTRASENA_I',
  'ALTA_SERVICIO_I', 'BAJA_SERVICIO_I', 'ATENCION_NOC_I',
  'CORTE_DEUDA_D', 'CORTE_SOLICITUD_D',
  'CAMBIO_TITULAR_D', 'CAMBIO_PLAN_D',
  'ALTA_SERVICIO_D', 'BAJA_SERVICIO_D',
];

const TIPOS_NOC = [...TIPOS_NOC_TECNICO, ...TIPOS_NOC_COMPLETA];

// ── Mapear tipo de servicio Siscadre → enum TipoOrden ────────
// Copia independiente de detectarTipo() (excel.service.js) para que
// Siscadre no dependa del servicio de Excel — mismo comportamiento,
// validado con datos reales de producción.
function detectarTipoOrden(servicio) {
  if (!servicio) return null;
  const s = servicio.toUpperCase().trim();

  // ── INTERNET ─────────────────────────────────────────────────
  if (s === 'INSTALACION(I)'          || s === 'INSTALACIÓN(I)')          return 'INSTALACION_I';
  if (s === 'ALTA DE SERVICIO(I)')                                         return 'ALTA_SERVICIO_I';
  if (s === 'ATENCION NOC(I)'         || s === 'ANTENCION NOC(I)')        return 'ATENCION_NOC_I';
  if (s === 'AVERIA(I)'               || s === 'AVERÍA(I)')               return 'AVERIA_I';
  if (s === 'BAJA DE SERVICIO(I)')                                         return 'BAJA_SERVICIO_I';
  if (s === 'CAMBIO DE CONTRASEÑA(I)' || s === 'CAMBIO DE CONTRASENA(I)') return 'CAMBIO_CONTRASENA_I';
  if (s === 'CAMBIO DE DOMICILIO(I)')                                      return 'CAMBIO_DOMICILIO_I';
  if (s === 'CAMBIO DE EQUIPO(I)')                                         return 'CAMBIO_EQUIPO_I';
  if (s === 'CAMBIO DE PLAN(I)')                                           return 'CAMBIO_PLAN_I';
  if (s === 'CAMBIO DE TITULAR(I)')                                        return 'CAMBIO_TITULAR_I';
  if (s === 'CORTE A SOLICITUD(I)')                                        return 'CORTE_SOLICITUD_I';
  if (s === 'CORTE POR DEUDA(I)')                                          return 'CORTE_DEUDA_I';
  if (s === 'RECONEXION(I)'           || s === 'RECONEXIÓN(I)')           return 'RECONEXION_I';
  if (s === 'RETIRO DE EQUIPO(I)')                                         return 'RETIRO_EQUIPO_I';
  if (s === 'TRASLADO(I)')                                                 return 'TRASLADO_I';

  // ── CABLE ─────────────────────────────────────────────────────
  if (s === 'INSTALACION(C)'          || s === 'INSTALACIÓN(C)')          return 'INSTALACION_C';
  if (s === 'ALTA DE SERVICIO(C)')                                         return 'ALTA_SERVICIO_C';
  if (s === 'AVERIA(C)'               || s === 'AVERÍA(C)')               return 'AVERIA_C';
  if (s === 'CAMBIO DE DOMICILIO(C)')                                      return 'CAMBIO_DOMICILIO_C';
  if (s === 'CAMBIO DE PLAN(C)')                                           return 'CAMBIO_PLAN_C';
  if (s === 'CAMBIO DE TITULAR(C)')                                        return 'CAMBIO_TITULAR_C';
  if (s === 'CORTE A SOLICITUD(C)')                                        return 'CORTE_SOLICITUD_C';
  if (s === 'CORTE POR DEUDA(C)')                                          return 'CORTE_DEUDA_C';
  if (s === 'INSTALACION DE ANEXO(C)' || s === 'INSTALACIÓN DE ANEXO(C)') return 'INSTALACION_ANEXO_C';
  if (s === 'MIGRACION FTTH(C)'       || s === 'MIGRACIÓN FTTH(C)')       return 'MIGRACION_FTTH_C';
  if (s === 'RECONEXION(C)'           || s === 'RECONEXIÓN(C)')           return 'RECONEXION_C';
  if (s === 'RETIRO DE EQUIPO(C)')                                         return 'RETIRO_EQUIPO_C';
  if (s === 'SUPERVICION(C)'          || s === 'SUPERVISIÓN(C)'
                                      || s === 'SUPERVISION(C)')          return 'SUPERVISION_C';
  if (s === 'TRASLADO(C)')                                                 return 'TRASLADO_C';

  // ── DÚO (Internet + Cable) ────────────────────────────────────
  if (s === 'INSTALACION(D)'          || s === 'INSTALACIÓN(D)')          return 'INSTALACION_D';
  if (s === 'ALTA DE SERVICIO(D)')                                         return 'ALTA_SERVICIO_D';
  if (s === 'AVERIA(D)'               || s === 'AVERÍA(D)')               return 'AVERIA_D';
  if (s === 'CAMBIO DE DOMICILIO(D)')                                      return 'CAMBIO_DOMICILIO_D';
  if (s === 'CAMBIO DE EQUIPO(D)')                                         return 'CAMBIO_EQUIPO_D';
  if (s === 'CAMBIO DE PLAN(D)')                                           return 'CAMBIO_PLAN_D';
  if (s === 'CAMBIO DE TITULAR(D)')                                        return 'CAMBIO_TITULAR_D';
  if (s === 'CORTE A SOLICITUD(D)')                                        return 'CORTE_SOLICITUD_D';
  if (s === 'CORTE POR DEUDA(D)')                                          return 'CORTE_DEUDA_D';
  if (s === 'RECONEXION(D)'           || s === 'RECONEXIÓN(D)')           return 'RECONEXION_D';
  if (s === 'RETIRO DE EQUIPO(D)')                                         return 'RETIRO_EQUIPO_D';
  if (s === 'TRASLADO(D)')                                                 return 'TRASLADO_D';
  if (s === 'BAJA DE SERVICIO(D)')                                         return 'BAJA_SERVICIO_D';

  // ── Fallback por palabras clave ───────────────────────────────
  if (s.includes('INSTAL')    && s.includes('ANEXO') && s.includes('(C)')) return 'INSTALACION_ANEXO_C';
  if (s.includes('MIGRACI')   && s.includes('(C)'))  return 'MIGRACION_FTTH_C';
  if (s.includes('INSTAL')    && s.includes('(I)'))  return 'INSTALACION_I';
  if (s.includes('INSTAL')    && s.includes('(C)'))  return 'INSTALACION_C';
  if (s.includes('INSTAL')    && s.includes('(D)'))  return 'INSTALACION_D';
  if (s.includes('CAMBIO')    && s.includes('EQUIPO') && s.includes('(I)')) return 'CAMBIO_EQUIPO_I';
  if (s.includes('CAMBIO')    && s.includes('EQUIPO') && s.includes('(D)')) return 'CAMBIO_EQUIPO_D';
  if (s.includes('CAMBIO')    && s.includes('PLAN')  && s.includes('(I)')) return 'CAMBIO_PLAN_I';
  if (s.includes('CAMBIO')    && s.includes('PLAN')  && s.includes('(C)')) return 'CAMBIO_PLAN_C';
  if (s.includes('CAMBIO')    && s.includes('PLAN')  && s.includes('(D)')) return 'CAMBIO_PLAN_D';
  if (s.includes('AVERI')     && s.includes('(I)'))  return 'AVERIA_I';
  if (s.includes('AVERI')     && s.includes('(C)'))  return 'AVERIA_C';
  if (s.includes('AVERI')     && s.includes('(D)'))  return 'AVERIA_D';
  if (s.includes('RECONEX')   && s.includes('(I)'))  return 'RECONEXION_I';
  if (s.includes('RECONEX')   && s.includes('(C)'))  return 'RECONEXION_C';
  if (s.includes('RECONEX')   && s.includes('(D)'))  return 'RECONEXION_D';
  if (s.includes('TRASLADO')  && s.includes('(I)'))  return 'TRASLADO_I';
  if (s.includes('TRASLADO')  && s.includes('(C)'))  return 'TRASLADO_C';
  if (s.includes('TRASLADO')  && s.includes('(D)'))  return 'TRASLADO_D';
  if (s.includes('BAJA')      && s.includes('(I)'))  return 'BAJA_SERVICIO_I';
  if (s.includes('BAJA')      && s.includes('(D)'))  return 'BAJA_SERVICIO_D';
  if (s.includes('ALTA')      && s.includes('(I)'))  return 'ALTA_SERVICIO_I';
  if (s.includes('ALTA')      && s.includes('(C)'))  return 'ALTA_SERVICIO_C';
  if (s.includes('ALTA')      && s.includes('(D)'))  return 'ALTA_SERVICIO_D';
  if (s.includes('CORTE')     && s.includes('(I)'))  return 'CORTE_SOLICITUD_I';
  if (s.includes('CORTE')     && s.includes('(C)'))  return 'CORTE_SOLICITUD_C';
  if (s.includes('CORTE')     && s.includes('(D)'))  return 'CORTE_SOLICITUD_D';
  if (s.includes('RETIRO')    && s.includes('(I)'))  return 'RETIRO_EQUIPO_I';
  if (s.includes('RETIRO')    && s.includes('(C)'))  return 'RETIRO_EQUIPO_C';
  if (s.includes('RETIRO')    && s.includes('(D)'))  return 'RETIRO_EQUIPO_D';
  if (s.includes('NOC')       && s.includes('(I)'))  return 'ATENCION_NOC_I';
  if (s.includes('SUPERVI')   && s.includes('(C)'))  return 'SUPERVISION_C';

  return null; // Tipo no reconocido — no se importa, se reporta como error
}

// ── Parsear fecha "dd/mm/yyyy" → Date ────────────────────────
function parsearFecha(fechaStr) {
  if (!fechaStr) return new Date();
  const partes = String(fechaStr).split('/');
  if (partes.length !== 3) return new Date();
  const [dia, mes, anio] = partes;
  const fecha = new Date(Number(anio), Number(mes) - 1, Number(dia));
  return isNaN(fecha.getTime()) ? new Date() : fecha;
}

// ── Obtener config Siscadre de una sede ───────────────────────
// ── Listar todas las conexiones Siscadre de una sede ──────────
const listarConexiones = async (req, res, next) => {
  try {
    const { sedeId } = req.params;

    if (req.usuario.rol !== 'SUPERADMIN' && sedeId !== req.usuario.sedeId) {
      return res.status(403).json({ error: 'No tienes acceso a esta sede' });
    }

    // ?incluirApoyo=1 suma las conexiones de las sedes que esta sede apoya
    // (la sede sin conexión propia sincroniza las de la sede apoyada).
    const incluirApoyo = ['1', 'true'].includes(String(req.query.incluirApoyo));
    const sedes = incluirApoyo ? await sedesQueAtiende(sedeId) : [sedeId];

    const conexiones = await prisma.siscadreConexion.findMany({ where: { sedeId: { in: sedes } },
      select: {
        id:               true,
        sedeId:           true,
        sede:             { select: { nombre: true } },
        tipoServicio:     true,
        siscadreHost:     true,
        siscadrePort:     true,
        siscadreUser:     true,
        siscadreDatabase: true,
        siscadreScript:   true,
        siscadreLastSync: true,
        activo:           true,
      },
      orderBy: { tipoServicio: 'asc' },
    });
    // Configuración de la sincronización automática (solo informativa, para mostrarla en el panel)
    const a = leerConfigAuto();
    const auto = { activo: a.activo, cadaMin: a.cadaMin, desde: a.desde, hasta: a.hasta };
    res.json(conexiones.map(c => ({ ...c, auto })));
  } catch (err) { next(err); }
};

// ── Guardar (crear o actualizar) UNA conexión Siscadre ────────
const guardarConexion = async (req, res, next) => {
  try {
    const { sedeId } = req.params;
    const { tipoServicio, host, port, user, password, database, script } = req.body;

    if (!tipoServicio || !['INTERNET', 'CABLE', 'MIXTO'].includes(tipoServicio)) {
      return res.status(400).json({ error: 'tipoServicio debe ser INTERNET, CABLE o MIXTO' });
    }
    if (!host || !user || !database) {
      return res.status(400).json({ error: 'Host, usuario y base de datos son obligatorios' });
    }

    const existente = await prisma.siscadreConexion.findUnique({
      where: { sedeId_tipoServicio: { sedeId, tipoServicio } },
      select: { id: true },
    });

    const dataBase = {
      siscadreHost:     host,
      siscadrePort:     port ? Number(port) : 3306,
      siscadreUser:     user,
      siscadreDatabase: database,
      siscadreScript:   script || null,
    };

    if (existente) {
      await prisma.siscadreConexion.update({
        where: { id: existente.id },
        data:  { ...dataBase, ...(password && { siscadrePassword: encrypt(password) }) },
      });
    } else {
      if (!password) {
        return res.status(400).json({ error: 'La contraseña es obligatoria para una conexión nueva' });
      }
      await prisma.siscadreConexion.create({
        data: { sedeId, tipoServicio, ...dataBase, siscadrePassword: encrypt(password) },
      });
    }

    res.json({ ok: true, mensaje: 'Conexión guardada' });
  } catch (err) { next(err); }
};

// ── Eliminar una conexión ──────────────────────────────────────
const eliminarConexion = async (req, res, next) => {
  try {
    await prisma.siscadreConexion.delete({ where: { id: req.params.id } });
    res.json({ ok: true, mensaje: 'Conexión eliminada' });
  } catch (err) {
    if (err.code === 'P2025') return res.status(404).json({ error: 'Conexión no encontrada' });
    next(err);
  }
};

// ── Probar conexión ───────────────────────────────────────────
const probarConexion = async (req, res, next) => {
  let conn;
  try {
    const { id } = req.params; // puede ser 'nueva' si aún no se guardó la conexión
    const { host, port, user, password, database } = req.body;

    let passwordFinal = password;

    // Solo buscar el password guardado si hay un id real (conexión existente)
    if (!passwordFinal && id && id !== 'nueva') {
      const conexion = await prisma.siscadreConexion.findUnique({
        where: { id },
        select: { siscadrePassword: true },
      });
      passwordFinal = conexion?.siscadrePassword ? decrypt(conexion.siscadrePassword) : null;
    }

    if (!host || !user || !passwordFinal || !database) {
      return res.status(400).json({ error: 'Completa todos los campos, incluyendo la contraseña' });
    }

    conn = await mysql.createConnection({
      host,
      port: Number(port) || 3306,
      user,
      password: passwordFinal,
      database,
      connectTimeout: 8000,
    });

    await conn.ping();
    res.json({ ok: true, mensaje: '✅ Conexión exitosa a Siscadre' });
  } catch (err) {
    res.status(400).json({ error: `No se pudo conectar: ${err.message}` });
  } finally {
    if (conn) await conn.end().catch(() => {});
  }
};

// Un choque de número que no se pudo resolver: cuenta como ERROR (no como "existe"),
// queda en detalles para el panel y en el log del servidor.
function registrarChoque(resultado, conexion, codigo, motivo) {
  resultado.errores++;
  resultado.detalles.push({ codigo, estado: 'error', motivo });
  console.warn(`[siscadre] (${conexion.tipoServicio}) ${codigo} NO importada: ${motivo}`);
}

// ── Sincronizar órdenes desde Siscadre ───────────────────────
// ── Ejecutar el sync de UNA conexión específica ───────────────
async function sincronizarConexion(conexion, sedeId) {
  let conn;
  const resultado = { tipoServicio: conexion.tipoServicio, nuevas: 0, existentes: 0, errores: 0, total: 0, detalles: [] };

  try {
    console.log(`[siscadre] (${conexion.tipoServicio}) conectando a ${conexion.siscadreHost}:${conexion.siscadrePort || 3306}...`);
    conn = await mysql.createConnection({
      host:           conexion.siscadreHost,
      port:           conexion.siscadrePort || 3306,
      user:           conexion.siscadreUser,
      password:       decrypt(conexion.siscadrePassword),
      database:       conexion.siscadreDatabase,
      connectTimeout: 15000,
    });
    console.log(`[siscadre] (${conexion.tipoServicio}) conectado, ejecutando script...`);

    if (!conexion.siscadreScript) {
      resultado.errorConexion = 'Esta conexión no tiene un script SQL configurado';
      return resultado;
    }

    const [rows] = await conn.execute({ sql: conexion.siscadreScript, timeout: 120000 });
    resultado.total = rows.length;
    console.log(`[siscadre] (${conexion.tipoServicio}) script devolvió ${rows.length} filas`);

    let i = 0;
    for (const row of rows) {
      i++;
      const codigoCompleto = String(row['NÚMERO DE ORDEN']);
      console.log(`[siscadre] (${conexion.tipoServicio}) fila ${i}/${rows.length}: ${codigoCompleto} — inicio`);
      const servicio  = row['SERVICIO'];
      const tipoOrden = detectarTipoOrden(servicio);

      // DESPUÉS:
        if (!tipoOrden) {
          resultado.errores++;
          resultado.detalles.push({
            codigo: codigoCompleto,
            estado: 'error',
            motivo: `Servicio no reconocido: "${servicio}"`,
          });
          continue;
        }

      {
        const existe = await prisma.ordenServicio.findFirst({
          where: { codigoSiscadre: codigoCompleto, sedeId },
          select: { id: true },
        });

        if (existe) {
          resultado.existentes++;
          resultado.detalles.push({ codigo: codigoCompleto, estado: 'existe' });
          console.log(`[siscadre] (${conexion.tipoServicio}) fila ${i}/${rows.length}: ${codigoCompleto} — ya existía`);
          continue;
        }

        // nServicio: últimos 4 dígitos si están libres; si otra orden de la sede ya
        // los usa (otra agencia, numeración que da la vuelta) se prueba con 5, 6… dígitos.
        const eleccion = await elegirNServicio(prisma, codigoCompleto, sedeId, {
          contrato: String(row['NÚMERO DE CONTRATO'] || '').trim(), tipoOrden,
        });
        if (eleccion.existe) {
          resultado.existentes++;
          resultado.detalles.push({ codigo: codigoCompleto, estado: 'existe' });
          console.log(`[siscadre] (${conexion.tipoServicio}) fila ${i}/${rows.length}: ${codigoCompleto} — ya existía (por número)`);
          continue;
        }
        if (eleccion.agotado) {
          registrarChoque(resultado, conexion, codigoCompleto, 'no se encontró un número de orden libre');
          continue;
        }
        let nServicio = eleccion.nServicio;

        const mensualidadStr = String(row['MENSUALIDAD'] || '0')
          .replace('S/ ', '')
          .replace(/,/g, '');
        const mensualidad = mensualidadStr === 'S/N' ? null : (parseFloat(mensualidadStr) || null);

        const numeroContrato = String(row['NÚMERO DE CONTRATO'] || '').trim();
        const abonado    = row['ABONADO']                || 'S/N';
        const dni        = row['DOCUMENTO DE IDENTIDAD'] || null;
        const celular    = row['TELÉFONO']               || null;
        const direccion  = row['DIRECCIÓN']              || 'S/D';
        const referencia = row['REFERENCIA']             || null;
        const sector     = row['SECTOR']                 || null;

        // Asegurar que el contrato exista antes de crear la orden
        // (misma lógica que confirmarExcel en contratos.controller.js)
        // Reutiliza exactamente la misma lógica que usa el import de Excel
        await upsertContratoDesdeOrden(prisma, {
          contrato:   numeroContrato,
          tipoOrden,
          abonado,
          dni,
          celular,
          direccion,
          referencia,
          sector,
        }, sedeId);

        // Verificar si el contrato ya tiene WAN registrada de una instalación previa
        const wanHeredada = await wanHeredableDelContrato(prisma, numeroContrato, tipoOrden, sedeId);

        // ── Resolver plan desde mensualidad (misma lógica que confirmarExcel) ──
          let planId = null;
          let mbps   = null;

          if (mensualidad != null && !isNaN(mensualidad)) {
            const esInternet = tipoOrden.endsWith('_I');
            const esDuo      = tipoOrden.endsWith('_D');

            if (esInternet || esDuo) {
              const tipoServicioPlan = esInternet ? 'INTERNET' : 'DUO';
              const plan = await prisma.planInternet.findFirst({
                where: { sedeId, activo: true, precio: { equals: mensualidad }, tipoServicio: tipoServicioPlan },
              });
              if (plan) {
                planId = plan.id;
                mbps   = plan.mbps;
              }
            }
          }

          // Actualizar mbps en el contrato si se resolvió un plan
          if (numeroContrato && planId) {
            await prisma.contrato.update({
              where: { numero_sedeId_tipoServicio: { numero: numeroContrato, sedeId, tipoServicio: (tipoOrden.endsWith('_I') ? 'INTERNET' : tipoOrden.endsWith('_C') ? 'CABLE' : 'DUO') } },
              data:  { mbps, planId },
            });
          }

        const estadoFinal = wanHeredada
          ? 'PENDIENTE_TECNICO'
          : (TIPOS_NOC.includes(tipoOrden) ? 'PENDIENTE_NOC' : 'PENDIENTE_TECNICO');

        const tipoServicioOrden = tipoOrden.endsWith('_I') ? 'INTERNET'
          : tipoOrden.endsWith('_C') ? 'CABLE'
          : tipoOrden.endsWith('_D') ? 'DUO'
          : null;

        const datosOrden = {
            codigoSiscadre: codigoCompleto,
            sedeId,
            estado: estadoFinal,
            tipoOrden,
            tipoServicio: tipoServicioOrden,
            fechaServicio: parsearFecha(row['FECHA CREA']),
            abonado,
            dni,
            direccion,
            referencia,
            sector,
            celular: celular || 'S/N',
            observacion: row['OBSERVACIÓN INICIAL'] || null,
            contrato: numeroContrato || null,
            mensualidad,
            ...(mbps   != null && { mbps }),
            ...(planId != null && { planId }),
            ...camposWanHeredada(wanHeredada),
        };

        // P2002 = carrera con otro proceso (sync manual + automática, etc.): otro creó
        // la misma orden o tomó ese número. Se revisa cuál de las dos y se reintenta una vez.
        try {
          await prisma.ordenServicio.create({ data: { ...datosOrden, nServicio } });
        } catch (err) {
          if (err.code !== 'P2002') throw err;
          const yaEsta = await prisma.ordenServicio.findFirst({
            where: { codigoSiscadre: codigoCompleto, sedeId }, select: { id: true },
          });
          if (yaEsta) {
            resultado.existentes++;
            resultado.detalles.push({ codigo: codigoCompleto, estado: 'existe' });
            console.log(`[siscadre] (${conexion.tipoServicio}) fila ${i}/${rows.length}: ${codigoCompleto} — existe (P2002)`);
            continue;
          }
          const otra = await elegirNServicio(prisma, codigoCompleto, sedeId, {
            omitir: [nServicio], contrato: numeroContrato, tipoOrden,
          });
          if (!otra.nServicio) {
            registrarChoque(resultado, conexion, codigoCompleto, `número ${nServicio} ocupado por otra orden`);
            continue;
          }
          nServicio = otra.nServicio;
          try {
            await prisma.ordenServicio.create({ data: { ...datosOrden, nServicio } });
          } catch (err2) {
            if (err2.code !== 'P2002') throw err2;
            registrarChoque(resultado, conexion, codigoCompleto, `número ${nServicio} ocupado por otra orden`);
            continue;
          }
        }

        resultado.nuevas++;
        resultado.detalles.push({ codigo: codigoCompleto, estado: 'importada', nServicio });
        console.log(`[siscadre] (${conexion.tipoServicio}) fila ${i}/${rows.length}: ${codigoCompleto} — importada (N° ${nServicio})`);

      }
    }

    console.log(`[siscadre] (${conexion.tipoServicio}) loop terminado, actualizando siscadreLastSync...`);
    await prisma.siscadreConexion.update({
      where: { id: conexion.id },
      data:  { siscadreLastSync: new Date() },
    });
    console.log(`[siscadre] (${conexion.tipoServicio}) listo`);

  } catch (err) {
    // Antes solo se capturaban los 3 errores de red más comunes y el resto
    // se relanzaba, terminando en un 500 genérico ("Error al sincronizar")
    // sin decir por qué — esto capturaba SOLO problemas de red, no de
    // credenciales/config de la conexión específica de cada sede (cada
    // sede apunta a su propio servidor MySQL con sus propias credenciales,
    // así que un fallo puntual de una sede casi siempre es de su config,
    // no del sistema en general).
    if (err.code === 'ECONNREFUSED' || err.code === 'ETIMEDOUT' || err.code === 'ENOTFOUND') {
      resultado.errorConexion = 'No se pudo conectar al servidor de Siscadre (host/puerto inaccesible)';
    } else if (err.code === 'ER_ACCESS_DENIED_ERROR') {
      resultado.errorConexion = 'Usuario o contraseña incorrectos para la base de datos de Siscadre';
    } else if (err.code === 'ER_BAD_DB_ERROR') {
      resultado.errorConexion = `La base de datos "${conexion.siscadreDatabase}" no existe en el servidor`;
    } else if (err.code === 'ER_PARSE_ERROR' || err.code === 'ER_NO_SUCH_TABLE' || err.code === 'ER_BAD_FIELD_ERROR') {
      resultado.errorConexion = `Error en el script SQL configurado: ${err.sqlMessage || err.message}`;
    } else {
      resultado.errorConexion = err.message || 'Error desconocido al sincronizar esta conexión';
    }
  } finally {
    if (conn) await conn.end().catch(() => {});
  }

  return resultado;
}

// ── POST /api/siscadre/:sedeId/sync ───────────────────────────
// Sincroniza TODAS las conexiones activas de la sede y, si apoya a otra
// (ej. Nueva Cajamarca → Naranjillo), también las de esa sede. Cada orden
// queda en la sede dueña de la conexión, así que no se duplica nada.
const sincronizar = async (req, res, next) => {
  try {
    const { sedeId } = req.params;

    if (req.usuario.rol !== 'SUPERADMIN' && sedeId !== req.usuario.sedeId) {
      return res.status(403).json({ error: 'No tienes acceso a esta sede' });
    }

    const sedes = await sedesQueAtiende(sedeId);
    const conexiones = await prisma.siscadreConexion.findMany({
      where:   { sedeId: { in: sedes }, activo: true },
      include: { sede: { select: { nombre: true } } },
    });
    // Primero las de la propia sede
    conexiones.sort((a, b) => (a.sedeId === sedeId ? 0 : 1) - (b.sedeId === sedeId ? 0 : 1));

    if (conexiones.length === 0) {
      return res.status(400).json({ error: 'Ni esta sede ni las que apoya tienen conexión Siscadre configurada' });
    }

    // Candado por conexión compartido con la sincronización automática:
    // si una conexión se está sincronizando justo ahora, no se pisa.
    const resultados = [];
    let ocupadas = 0;
    for (const conexion of conexiones) {
      const lock = await conCandado(candadoConexion(conexion.id), () => sincronizarConexion(conexion, conexion.sedeId));
      if (lock.ocupado) {
        ocupadas++;
        resultados.push({
          tipoServicio: conexion.tipoServicio, nuevas: 0, existentes: 0, errores: 0, total: 0, detalles: [],
          errorConexion: 'Ya se está sincronizando, intenta en un momento',
          sedeId: conexion.sedeId, sedeNombre: conexion.sede.nombre,
        });
        continue;
      }
      resultados.push({ ...lock.valor, sedeId: conexion.sedeId, sedeNombre: conexion.sede.nombre });
    }
    // Si TODAS estaban ocupadas, 409; si solo alguna, se informa en su resultado
    if (ocupadas === conexiones.length) {
      return res.status(409).json({ error: 'Ya se está sincronizando, intenta en un momento' });
    }

    const totales = resultados.reduce((acc, r) => ({
      total:      acc.total      + r.total,
      nuevas:     acc.nuevas     + r.nuevas,
      existentes: acc.existentes + r.existentes,
      errores:    acc.errores    + r.errores,
    }), { total: 0, nuevas: 0, existentes: 0, errores: 0 });

    // Totales por sede, para avisar cuántas entraron de cada una
    const porSede = [];
    for (const r of resultados) {
      let s = porSede.find(x => x.sedeId === r.sedeId);
      if (!s) porSede.push(s = { sedeId: r.sedeId, sedeNombre: r.sedeNombre, total: 0, nuevas: 0, existentes: 0, errores: 0 });
      s.total += r.total; s.nuevas += r.nuevas; s.existentes += r.existentes; s.errores += r.errores;
    }

    res.json({ ok: true, ...totales, syncAt: new Date(), porConexion: resultados, porSede });

  } catch (err) { next(err); }
};

module.exports = { listarConexiones, guardarConexion, eliminarConexion, probarConexion, sincronizar, sincronizarConexion };